import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { statSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "same-thread-fixture.js");
const ok = { stdout: "ok", stderr: "", exitCode: 0 };

async function run(cmd: string[], env = {}) {
  // On macOS, the watch for the parent's exit counts as work that could still settle a promise.
  if (isMacOS) env = { BUN_FEATURE_FLAG_NO_ORPHANS: undefined, ...env };
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, PLAIN_BUN: bunExe(), ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

// Either timer would hide a turn that is left open.
const noDeadline = { BUN_JSC_jsThreadErrorDeadline: "1000000", BUN_GC_TIMER_DISABLE: "1" };
const shortDeadline = { BUN_JSC_jsThreadErrorDeadline: "50" };
const names = (await run([bunExe(), "--useJSThreads", fixture])).stdout.split("\n");

describe.each([
  ["from source", {}],
  ["on one carrier", { BUN_JSC_jsThreadCarriers: "1" }],
])("%s", (_, env) => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name], { ...env, ...noDeadline })).toEqual(ok);
  });
});

describe.each([[[]], [["--aot-testing=CheckSharingAtRunTime"]]])("compiled %j", flags => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-same-thread", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run([bunExe(), "compile", ...flags, fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run([executable, name], noDeadline)).toEqual(ok);
  });
});

// The fixture's threads run unknown code, so nearly all of it is shared. Here the analysis has to find out what is.
test.concurrent(
  "what a continuation shares with the settler is known to the compiler",
  async () => {
    using dir = tempDir("threads-same-thread", {
      "main.mjs": `
        const fill = list => { for (let i = 0; i < 1000; i++) list.push(i); return list; };
        const gate = Promise.withResolvers(), answer = Promise.withResolvers();
        const thread = new Thread(async () => {
          const own = { id: Thread.current.id }, back = [];
          const given = fill(await gate.promise);
          answer.resolve(back);
          fill(back);
          return own.id === Thread.current.id && given;
        });
        const forth = [];
        setTimeout(() => (gate.resolve(forth), fill(forth)));
        const [back] = await Promise.all([answer.promise]);
        fill(back);
        console.log((await thread.asyncJoin()).length, back.length, Thread.current.id);`,
    });
    const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(dir), name));
    const compile = [bunExe(), "compile", "--aot-testing=CheckSharingAtRunTime", main, "--outfile", outfile];
    expect(await run(compile)).toMatchObject({ exitCode: 0 });
    expect(await run([outfile])).toEqual({ ...ok, stdout: "2000 2000 0" });
  },
  120_000,
);

test.concurrent.each(["0", "Bun.sleep(1)", "once(AbortSignal.timeout(50), 'abort')"])(
  "a top-level await that only awaiting Threads could settle exits with 13, after %s",
  async first => {
    const source = `
      import { once } from "node:events";
      await new Promise(resolve => new Thread(async () => {
        await ${first};
        console.log("stuck");
        resolve(await new Promise(() => {}));
      }));`;
    expect(await run([bunExe(), "--useJSThreads", "-e", source])).toMatchObject({ stdout: "stuck", exitCode: 13 });
  },
);

// Such a Thread sleeps outside of its event loop, to look for a deadlock.
test.concurrent("a Thread that has only an import left is woken for its top-level await", async () => {
  using dir = tempDir("threads-same-thread", {
    "main.mjs": `
      const box = (globalThis.box = { resume: null });
      const threads = [0, 1, 2].map(() => new Thread(() => import("./lib.mjs")));
      for (let i = 0; i < 20; i++) {
        while (!Atomics.load(box, "resume")) Atomics.wait(box, "resume", null);
        Bun.sleepSync(1);
        Atomics.exchange(box, "resume", null)();
      }
      for (const thread of threads) await thread.join();
      console.log("ok");`,
    "lib.mjs": `
      for (let i = 0; i < 20; i++)
        await new Promise(resolve => (Atomics.store(box, "resume", resolve), Atomics.notify(box, "resume")));`,
  });
  expect(await run([bunExe(), "--useJSThreads", join(String(dir), "main.mjs")])).toEqual(ok);
});

async function runProgram(files: Record<string, string>, env = {}) {
  using dir = tempDir("threads-same-thread", files);
  return await run([bunExe(), "--useJSThreads", join(String(dir), Object.keys(files)[0])], env);
}

describe("a deadlock beside a Worker", () => {
  const start = `
    import { deepStrictEqual, throws } from "node:assert";
    import { once } from "node:events";
    import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
    const findDeadlock = () => throws(() => new Thread(() => new Promise(() => {})).join(), /Deadlock/);
    const word = workerData ?? new Int32Array(new SharedArrayBuffer(8));
    const worker = isMainThread && new Worker(import.meta.filename, { workerData: word });`;
  const beside = (inWorker: string, inMain: string) => ({
    "main.mjs": `${start}
      if (worker) {
        await once(worker, "message");
        ${inMain}
        await worker.terminate();
        console.log("ok");
      } else {
        ${inWorker}
      }`,
  });

  test.concurrent("is not hidden by what the Worker's Threads have left", async () => {
    const inWorker = `
      globalThis.signal = new Thread(() => AbortSignal.timeout(1e6)).join();
      parentPort.on("message", () => {}).postMessage(0);`;
    expect(await runProgram(beside(inWorker, "findDeadlock();"))).toEqual(ok);
  });

  // The Worker makes room among the timeouts of ended Threads, once the main thread's scheduler has fallen asleep.
  // A program cannot see when that is.
  test.concurrent("is found after a timeout that has been collected", async () => {
    const inWorker = `
      parentPort.postMessage(0);
      Atomics.wait(word, 0, 0);
      Bun.sleepSync(800);
      for (let i = 0; i < 20; i++) new Thread(() => void AbortSignal.timeout(50)).join();`;
    const inMain = `
      new Thread(() => void AbortSignal.timeout(1200)).join();
      Bun.gc(true);
      Atomics.store(word, 0, 1), Atomics.notify(word, 0);
      findDeadlock();`;
    expect(await runProgram(beside(inWorker, inMain))).toEqual(ok);
  });

  test.concurrent("is not found while the Worker can post to an unref'd channel", async () => {
    const inWorker = `
      parentPort.postMessage(0);
      Atomics.wait(word, 0, 0);
      Bun.sleepSync(40);
      new BroadcastChannel("a").postMessage(0);`;
    const inMain = `
      new Thread(() => new Promise(onmessage => {
        (globalThis.channel = Object.assign(new BroadcastChannel("a"), { onmessage })).unref();
        Atomics.store(word, 0, 1), Atomics.notify(word, 0);
      })).join();`;
    expect(await runProgram(beside(inWorker, inMain))).toEqual(ok);
  });

  // Its caller would go on without the lock. The main thread's deadlocks take as long to find as the Worker's would.
  test.concurrent("is not thrown by a Condition.wait() that is taking its lock back", async () => {
    const inWorker = `
      const [lock, condition, source] = [new Lock(), new Condition(), Promise.withResolvers()];
      const afterOwnCallback = source.promise.then(() => {});
      parentPort.postMessage(0);
      lock.hold(() => {
        new Thread(() => lock.asyncHold(() => {
          new Thread(() => condition.notify()).join();
          source.resolve();
          Atomics.store(word, 0, 1), Atomics.notify(word, 0);
          return afterOwnCallback;
        }));
        try {
          for (;;) condition.wait(lock);
        } catch {
          Atomics.store(word, 1, 1);
        }
      });`;
    const inMain = `
      Atomics.wait(word, 0, 0);
      for (let i = 0; i < 20; i++) findDeadlock();
      deepStrictEqual(Atomics.load(word, 1), 0);`;
    expect(await runProgram(beside(inWorker, inMain))).toEqual(ok);
  });
});

describe("a deadlock of a Thread's join()", () => {
  const joinsReader = `function work() {
    const config = Bun.file(import.meta.path).text();
    return new Thread(async () => await config).join();
  }`;
  test.concurrent.each([
    "await new Thread(work).asyncJoin()",
    "new Thread(work)",
    "await new Promise(resolve => new Thread(() => resolve(work())))",
    "setTimeout(() => process.stdout.write(' '), 200); await new Thread(() => new Thread(work).join()).asyncJoin()",
  ])("is an uncaught error after %s", async main => {
    expect(await runProgram({ "main.mjs": `${joinsReader} ${main}` })).toEqual({
      stdout: "",
      stderr: expect.stringMatching(/error: Deadlock: .* to wait for Thread \d+/),
      exitCode: 1,
    });
  });

  test.concurrent("is not found under a timeout of node:vm", async () => {
    const source = `
      globalThis.stuck = new Thread(() => new Promise(() => {}));
      const joined = new Thread(() => require("node:vm").runInThisContext("stuck.join()", { timeout: 300 })).asyncJoin();
      console.log(await joined.catch(error => error.code));`;
    expect(await runProgram({ "main.mjs": source })).toEqual({ ...ok, stdout: "ERR_SCRIPT_EXECUTION_TIMEOUT" });
  });

  // Each outlasts the first two looks, which a program cannot see.
  const child = (code: string) => `Bun.spawn([process.execPath, "-e", "Bun.sleepSync(200); ${code}"])`;
  test.concurrent.each([
    "setTimeout(resolve, 200).unref()",
    "Atomics.waitAsync({ word: 0 }, 'word', 0, 200).value.then(resolve)",
    "Atomics.waitAsync(Object.assign(thread, { word: 0 }), 'word', 0, 200).value.then(resolve)",
    "Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200).value.then(resolve)",
    `const child = ${child("")}; child.unref(); child.exited.then(resolve)`,
    "new Thread(() => AbortSignal.timeout(200)).join().onabort = resolve",
    "globalThis.registry = new FinalizationRegistry(resolve); for (let i = 0; i < 100; i++) registry.register({})",
    "globalThis.two = [resolve, Object].map(it => new FinalizationRegistry(it)); Array.from({ length: 100 }, () => ({})).forEach(it => (two[0].register(it), two[1].register({}, it)))",
    "process.on('unhandledRejection', resolve); Bun.sleepSync(200); Promise.reject()",
    ...(isWindows
      ? []
      : [
          `process.on("SIGUSR2", resolve); Bun.spawnSync(["sh", "-c", "(sleep 0.2; kill -USR2 $PPID) &"], { stdio: ["ignore", "ignore", "ignore"] })`,
        ]),
  ])("is not found while the main thread has %s", async settle => {
    const source = `
      const { promise, resolve } = Promise.withResolvers();
      const thread = new Thread(() => new Thread(async () => (await promise, "ok")).join());
      ${settle};
      console.log(await thread.asyncJoin());`;
    expect(await runProgram({ "main.mjs": source })).toEqual(ok);
  });
});

// The Thread blocks while its function is compiled. Code that is ready, but that it cannot install, refers to the target of the registry.
// How long the function runs decides whether the Thread gets to install the code before it blocks.
test.concurrent.each([10_000, 20_000, 40_000])(
  "a FinalizationRegistry that optimized code of a blocked Thread holds up is no deadlock, after %d turns",
  async turns => {
    const source = `
      const { promise, resolve } = Promise.withResolvers();
      globalThis.registry = new FinalizationRegistry(resolve);
      function work() {
        const list = Array.from({ length: ${turns} }, () => ({ n: 0 }));
        const add = () => { for (let i = 0; i < list.length; i++) list[i].n++; };
        add();
        registry.register(list);
      }
      const waits = () => new Thread(async () => (await promise, "ok")).join();
      const thread = new Thread(() => (work(), waits()));
      console.log(await thread.asyncJoin());`;
    expect(await runProgram({ "main.mjs": source }, { BUN_JSC_useJSThreadsJIT: "1" })).toEqual(ok);
  },
);

const workWithShortCompilations: [name: string, work: string][] = [
  [
    "an inlined function",
    `const strings = new Function("return (s => s)\`a\`");
     const add = n => { let sum = 0; for (let i = 0; i < n; i++) sum += i & 255 ? 0 : strings().length; return sum; };
     registry.register(strings());
     for (let i = 0; i < 3; i++) add(200), letCompilerWork();
     for (let i = 0; i < 5; i++) add(400);`,
  ],
  [
    "an inlined closure",
    `const make = new Function("return () => tag\`a\`"), functions = [make(), make()];
     globalThis.add = new Function("functions", "n", "let sum = 0; for (let i = 0; i < n; i++) sum += i > 1 ? 0 : functions[i]().length; return sum;");
     registry.register(functions[0]());
     for (let i = 0; i < 3; i++) add(functions, 200), letCompilerWork();
     for (let i = 0; i < 5; i++) add(functions, 400);`,
  ],
  [
    "a closure that optimized code of a closure inlines",
    `const make = new Function("return () => tag\`a\`"), functions = [make(), make()];
     const add = n => { let sum = 0; for (let i = 0; i < n; i++) sum += i > 1 ? 0 : functions[i]().length; return sum; };
     registry.register(functions[0]());
     for (let i = 0; i < 3; i++) add(200), letCompilerWork();
     for (let i = 0; i < 5; i++) add(400);`,
  ],
  [
    "a function with new Baseline code",
    `const strings = new Function("for (let i = 0; i < 600; i++); return (s => s)\`a\`");
     registry.register(strings());`,
  ],
];
const workWithLongCompilations: [name: string, work: string][] = [
  [
    "a function that takes long to compile",
    `const unused = Buffer.alloc(170_000, "x.a = x.b + x(x);").toString();
     registry.register(new Function("x", "for (let i = 0; i < 600; i++); if (x) {" + unused + "} return (s => s)\`a\`")());`,
  ],
  [
    "a function that takes long to compile for the Thread that waits",
    `const unused = Buffer.alloc(170_000, "x.a = x.b + x(x);").toString();
     globalThis.compile = new Function("x", "for (let i = 0; i < 600; i++); if (x) {" + unused + "} return (s => s)\`a\`");`,
  ],
];
function waitForRegistry(work: string) {
  return `
    const { promise, resolve } = Promise.withResolvers();
    globalThis.registry = new FinalizationRegistry(resolve);
    globalThis.tag = strings => strings;
    const letCompilerWork = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    function work() {
      ${work}
    }
    const waits = () => new Thread(async () => {
      if (globalThis.compile) registry.register(compile()), (globalThis.compile = null);
      await promise;
      return "ok";
    }).join();
    const thread = new Thread(() => (work(), waits()));
    console.log(await thread.asyncJoin());`;
}

// Until the blocked Thread has installed such code, it keeps more than its weak references, and with that the target of the registry.
test.concurrent.each([...workWithShortCompilations, ...workWithLongCompilations])(
  "a FinalizationRegistry that %s holds up is no deadlock",
  async (_, work) => {
    expect(await runProgram({ "main.mjs": waitForRegistry(work) }, { BUN_JSC_useJSThreadsJIT: "1" })).toEqual(ok);
  },
);

// As on a machine that gives a Thread no processor for longer than one look for a deadlock waits for it.
const installingLate = { BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_jsThreadCollectionsBeforeInstalling: "2" };

test.concurrent.each(workWithShortCompilations)(
  "a FinalizationRegistry that %s holds up is no deadlock while its Thread is slow to install that",
  async (_, work) => {
    // One can install its code before it blocks.
    const runs = Array.from({ length: 4 }, () => runProgram({ "main.mjs": waitForRegistry(work) }, installingLate));
    for (const run of runs) expect(await run).toEqual(ok);
  },
  30_000,
);

test.concurrent.each([
  ["a Thread that joins another", "new Thread(() => (compile(), new Thread(never).join()))"],
  [
    "one that does so inside of a native function",
    "new Thread(() => [2, 1].sort(() => (compile(), new Thread(never).join())))",
  ],
  [
    "one that awaits after its event loop has run",
    "new Thread(() => new Thread(async () => (await Bun.sleep(5), compile(), await never())).join())",
  ],
  [
    "the heir of an ended Thread",
    `(() => {
      const controller = new Thread(() => {
        const controller = new AbortController();
        controller.signal.addEventListener("abort", () => (compile(), Atomics.store(state, "hasRun", true)));
        return controller;
      }).join();
      controller.abort();
      while (!Atomics.load(state, "hasRun")) Bun.sleepSync(1);
      return new Thread(() => new Thread(never).join());
    })()`,
  ],
])(
  "a deadlock is found while %s has code to install",
  async (_, thread) => {
    const source = `
      const state = { hasRun: false };
      const compile = new Function("for (let i = 0; i < 600; i++);");
      const never = () => new Promise(() => {});
      await ${thread}.asyncJoin();`;
    expect(await runProgram({ "main.mjs": source }, installingLate)).toEqual({
      stdout: "",
      stderr: expect.stringContaining("error: Deadlock"),
      exitCode: 1,
    });
  },
  30_000,
);

test.concurrent("a deadlock is found without collections", async () => {
  const source = `
    await new Thread(() => new Thread(() => new Promise(() => {})).join()).asyncJoin();`;
  expect(await runProgram({ "main.mjs": source }, { BUN_JSC_useGC: "0" })).toEqual({
    stdout: "",
    stderr: expect.stringContaining("error: Deadlock"),
    exitCode: 1,
  });
});

// The compiler needs longer than one look for a deadlock waits for it.
test("a compilation that takes very long is no deadlock", async () => {
  const size = isDebug || isASAN ? 10_000 : 240_000;
  const source = `
    const { promise, resolve } = Promise.withResolvers();
    globalThis.registry = new FinalizationRegistry(resolve);
    const thread = new Thread(() => {
      const unused = Buffer.alloc(${size} * 17, "x.a = x.b + x(x);").toString();
      registry.register(new Function("x", "for (let i = 0; i < 600; i++); if (x) {" + unused + "} return (s => s)\`a\`")());
      return new Thread(async () => (await promise, "ok")).join();
    });
    console.log(await thread.asyncJoin());`;
  expect(await runProgram({ "main.mjs": source }, { BUN_JSC_useJSThreadsJIT: "1" })).toEqual(ok);
}, 30_000);

// Each collection waits for the Thread that has deferred them, so a look takes longer than the time between two. That Thread can install no code.
// $vm is in a JavaScriptCore with assertions, which a debug build and an ASAN build link.
test.concurrent.skipIf(!isDebug && !isASAN)(
  "a deadlock is found although each look for it takes long",
  async () => {
    const source = `
    new Thread(() => {
      new Function("for (let i = 0; i < 600; i++);")();
      $vm.withCollectionsDeferred(() => Atomics.wait({ v: 0 }, "v", 0));
    });
    await new Thread(() => new Thread(() => new Promise(() => {})).join()).asyncJoin();`;
    expect(
      await runProgram({ "main.mjs": source }, { BUN_JSC_useJSThreadsJIT: "1", BUN_JSC_useDollarVM: "1" }),
    ).toEqual({ stdout: "", stderr: expect.stringContaining("error: Deadlock"), exitCode: 1 });
  },
  30_000,
);

// Until it is installed, the compilation keeps alive what the code refers to. Bun's own idle collections would install it later.
test.concurrent("finished code for the main thread is installed while that waits in its event loop", async () => {
  const source = `
    const state = { isCompiled: 0, target: null };
    function compile(name) {
      // Functions with the same source would share their code.
      const strings = new Function("for (let i = 0; i < 600; i++); return (s => s)\`a\` //" + name);
      state.target = strings();
    }
    // It is there before, because starting a Thread wakes the main thread.
    const watcher = new Thread(() => {
      Atomics.wait(state, "isCompiled", 0);
      const reference = new Thread(() => {
        const reference = new WeakRef(state.target);
        state.target = null;
        return reference;
      }).join();
      // Nothing shows when the compiler has finished. There is only one look, because a collection leaves work that wakes the main thread too.
      Bun.sleepSync(600);
      Bun.gc(true);
      return new Thread(() => (reference.deref() ? "still held" : "ok")).join();
    });
    setTimeout(compile, 1, "first");
    // By then the first has been installed.
    setTimeout(() => {
      compile("second");
      Atomics.store(state, "isCompiled", 1);
      Atomics.notify(state, "isCompiled");
    }, 150);
    console.log(await watcher.asyncJoin());`;
  const env = { BUN_JSC_useJSThreadsJIT: "1", BUN_IDLE_GC_SECONDS: "0", BUN_GC_TIMER_DISABLE: "1" };
  expect(await runProgram({ "main.mjs": source }, env)).toEqual(ok);
});

test("beforeExit is not emitted again for each function that is compiled for a Thread that only waits for others", async () => {
  const source = `
    let count = 0;
    process.on("beforeExit", () => count++).on("exit", () => console.log(count === 1 ? "ok" : count));
    new Thread(async () => {
      const unused = Buffer.alloc(30 * 17, "x.a = x.b + x(x);");
      const functions = Array.from({ length: 20 }, (_, i) => new Function("n", "x", "for (let i = 0; i < n; i++); if (x) {" + unused + "} //" + i));
      for (const func of functions) func(1);
      const server = Bun.serve({ port: 0, fetch: () => new Response() });
      await Bun.sleep(150);
      for (const func of functions) func(600);
      server.unref();
      await new Promise(() => {});
    });`;
  const runs = Array.from({ length: isDebug || isASAN ? 4 : 12 }, () =>
    runProgram({ "main.mjs": source }, { BUN_JSC_useJSThreadsJIT: "1" }),
  );
  for (const run of runs) expect(await run).toEqual(ok);
});

test.concurrent.each(["pair()", "new Thread(pair).join()", "await new Thread(pair).asyncJoin()"])(
  "the failure that has led to a deadlock is printed first, after %s",
  async main => {
    const source = `
      function pair() {
        const consumer = new Thread(() => new Promise(() => {}));
        const producer = new Thread(() => { throw new Error("of the " + "producer"); });
        return [consumer.join(), producer.join()];
      }
      ${main}`;
    expect(await runProgram({ "main.mjs": source })).toEqual({
      stdout: "",
      stderr: expect.stringMatching(/Error: of the producer.*error: Deadlock/s),
      exitCode: 1,
    });
  },
);

test.concurrent(
  "the failure that has led to a hang beside a timer is printed",
  async () => {
    const source = `
    new Thread(() => void setInterval(() => {}, 100));
    new Thread(() => { throw new Error("of the " + "producer"); });
    new Thread(() => new Promise(() => {})).join();`;
    await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "-e", source], env: bunEnv, stderr: "pipe" });
    let stderr = "";
    for await (const chunk of proc.stderr) if ((stderr += Buffer.from(chunk)).includes("of the producer")) break;
    expect(stderr).toContain("of the producer");
  },
  30_000,
);

test.concurrent.skipIf(!isLinux)(
  "no deadlock while the waiter thread watches the child of an ended Thread",
  async () => {
    const source = `
    const [exited] = new Thread(() => { const child = Bun.spawn(["sleep", "0.3"], { stdout: "ignore" }); child.unref(); return [child.exited]; }).join();
    console.log(await new Thread(async () => (await exited, "ok")).join());`;
    const env = { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "0" };
    expect(await run([bunExe(), "--useJSThreads", "-e", source], env)).toEqual(ok);
  },
);

// Each list is filled on two threads, unless the reaction waits for the function that has settled the promise.
describe.each([[[]], [["--aot-testing=CheckSharingAtRunTime"]]])("no write is lost with %j", flags => {
  const fill = `for (let i = 0; i < 1e5; i++) list.push({ i });`;
  const programs = {
    "resolve() with a promise": `
      new Thread(() => { const list = []; resolve(Promise.resolve(list)); ${fill} });
      promise.then(list => { ${fill} console.log(list.length); });`,
    ...Object.fromEntries(
      ["Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 0.2)", "new Thread(() => {}).join()"].map(wait => [
        `a reaction without a callback, and ${wait}`,
        `const passedOn = promise.catch(() => {}), state = { isAdded: 0 };
        new Thread(() => {
          const done = passedOn.then(list => { ${fill} console.log(list.length); });
          Atomics.store(state, "isAdded", 1);
          return done;
        });
        while (!Atomics.load(state, "isAdded"));
        (function () { const list = []; resolve(list); ${wait}; ${fill} })();`,
      ]),
    ),
  };
  test.concurrent.each(Object.entries(programs))(
    "%s",
    async (_, source) => {
      using dir = tempDir("threads-same-thread", {
        "main.mjs": `const { promise, resolve } = Promise.withResolvers(); ${source}`,
      });
      const [main, outfile] = ["main.mjs", isWindows ? "program.exe" : "program"].map(name => join(String(dir), name));
      expect(await run([bunExe(), "compile", ...flags, main, "--outfile", outfile])).toMatchObject({ exitCode: 0 });
      expect(await run([outfile])).toEqual({ ...ok, stdout: "200000" });
    },
    120_000,
  );
});

describe.skipIf(!isLinux)("Threads that await for good", () => {
  test.concurrent("do not keep the descriptors of their event loops", async () => {
    const source = `
      for (let i = 0; i < 600; i++)
        await new Promise(used => new Thread(async () => ((await Bun.udpSocket({})).close(), await new Promise(used))));
      console.log(require("node:fs").readdirSync("/proc/self/fd").length);`;
    const { stdout, ...rest } = await run([bunExe(), "--useJSThreads", "-e", source], {
      BUN_JSC_jsThreadCarriers: "2",
    });
    expect(Number(stdout)).toBeWithin(3, 300);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  // Nothing shows when a Thread with a timer has become dormant.
  const leave = (work: string) => `
    await Promise.all([1, 2, 3, 4].map(() => new Promise(started => new Thread(() => (${work}, new Promise(started))))));
    await Bun.sleep(10);`;
  async function runIsolatedFiles(body: string, carriers: number) {
    const source = `test("awaits", async () => { ${body} });`;
    using dir = tempDir(
      "threads-same-thread",
      Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${i}.test.js`, source])),
    );
    const env = { BUN_JSC_jsThreadCarriers: `${carriers}`, BUN_JSC_numberOfGCMarkers: "1", UV_THREADPOOL_SIZE: "2" };
    return await run([bunExe(), "test", "--useJSThreads", "--isolate", String(dir)], env);
  }

  test.concurrent.each([
    [
      "alone",
      `for (const past of [Object, Bun.sleep]) expect(() => new Thread(async () => (await past(1), await new Promise(() => {}))).join()).toThrow("Deadlock");`,
    ],
    ["with a timeout", leave("AbortSignal.timeout(1e6)")],
  ])("leave their native threads to the next file under --isolate, %s", async (_, body) => {
    const count = `console.log("tasks", require("node:fs").readdirSync("/proc/self/task").length);`;
    const { stdout, exitCode } = await runIsolatedFiles(body + count, 2);
    const counts = stdout.match(/(?<=tasks )\d+/g)!.map(Number);
    expect(counts[39] - counts[9]).toBeLessThan(15);
    expect(exitCode).toBe(0);
  });

  // Terminating the blocked one also retires any carrier that is not idle yet, so the number of native threads varies.
  test.concurrent("leave their native threads to the next file under --isolate, beside a blocked one", async () => {
    const body = `
      const { readlinkSync } = require("node:fs");
      const ids = new Set();
      new Thread(() => Atomics.wait({ word: 0 }, "word", 0));
      ${leave(`ids.add(readlinkSync("/proc/thread-self"))`)}
      console.log(...ids);`;
    const { stdout, exitCode } = await runIsolatedFiles(body, 8);
    const ids = stdout.match(/(?<=task\/)\d+/g)!;
    // Usually about three in each file. None if they are terminated.
    const timesReused = ids.length - new Set(ids).size;
    expect(timesReused).toBeGreaterThan(10);
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("an exit with 0 under bun test", () => {
  const fails = `test("fails", () => { throw new Error(); });`;
  const failsBetweenTests = `describe("fails", () => { throw new Error(); });`;
  const exits = (code: string) => `test("exits", async () => { ${code} });`;
  const onThread = (exit: string) => exits(`new Thread(() => ${exit}).join();`);
  const vitest = `import { afterEach, test } from "vitest";`;
  const skipsFailures = `afterEach(context => { if (context.task.result?.state === "fail") context.skip(); });`;
  const passesOnRetry = `let tries = 0; test("flaky", () => expect(tries++).toBe(1), { retry: 1 });`;
  const inAfterEach = `afterEach(() => new Thread(() => process.exit(0)).join());`;
  // The WebSocket is closed just before the Threads of the file are ended.
  const asFileEnds = exits(`
    const state = { go: 0 };
    const thread = new Thread(() => (Atomics.wait(state, "go", 0), process.exit(0)));
    const close = () => (Atomics.store(state, "go", 1), Atomics.notify(state, "go"), thread.join());
    await new Promise((open, reject) => {
      const websocket = { open, message() {}, close };
      const { port } = Bun.serve({ port: 0, fetch: (request, server) => void server.upgrade(request), websocket });
      new WebSocket("ws://localhost:" + port).onerror = reject;
    });`);
  const inWorker =
    `import { Worker } from "node:worker_threads";` +
    exits(`
    const worker = new Worker("new Thread(() => process.exit(0))", { eval: true });
    process.exit(40 + (await new Promise(resolve => worker.on("exit", resolve))));`);

  test.each([
    ["keeps a failure, on a Thread whose file has just ended", [fails + asFileEnds], 1],
    ["keeps the failure of an earlier file, on a Thread", [fails, onThread("process.exit(0)")], 1],
    ["keeps an error between tests, on a Thread", [failsBetweenTests + onThread("process.exit()")], 1],
    ["keeps a failure to load, on a Thread", ["throw new Error();", onThread("process.exit(0)")], 1],
    ["stays 0 if the test is expected to fail", [fails.replace("test", "test.failing") + inAfterEach], 0],
    [
      "is not implied by process.exitCode",
      [fails + onThread("process.exit((process.exitCode = 0) + 40 + process.exitCode)")],
      40,
    ],
    [
      "keeps a test.failing() that has passed, on a Thread",
      [`test.failing("passes", () => {});` + onThread("process.exit(0)")],
      1,
    ],
    [
      "keeps a failure while the main thread resets the code",
      [fails + exits("new Thread(() => process.exit(0)); for (;;) process.exitCode = 0;")],
      1,
    ],
    ["stays 0 after a retry that has passed", [passesOnRetry + onThread("process.exit(0)")], 0],
    ["stays 0 after a test.fails()", [vitest + fails.replace("test", "test.fails") + onThread("process.exit(0)")], 0],
    [
      "stays 0 after a failure that a hook has skipped",
      [vitest + skipsFailures + fails + onThread("process.exit(0)")],
      0,
    ],
    ["stays 0 if nothing has failed", [asFileEnds], 0],
    ["stays 0 on the main thread", [fails + exits("new Thread(() => {}).join(); process.exit(0);")], 0],
    ["stays 0 on the Thread of a Worker", [fails + inWorker], 40],
  ])("%s", async (_, sources, exitCode) => {
    const files = [...sources, `console.log("next file");`].map((source, i) => [`${i}.test.js`, source]);
    using dir = tempDir("threads-same-thread", Object.fromEntries(files));
    const paths = files.map(([name]) => join(String(dir), name));
    const result = await run([bunExe(), "test", "--useJSThreads", "--isolate", ...paths]);
    expect(result).toMatchObject({ stdout: expect.not.stringContaining("next file"), exitCode });
  });

  test("keeps a failure under --parallel", async () => {
    using dir = tempDir("threads-same-thread", { "a.test.js": fails + asFileEnds, "b.test.js": exits("") });
    const result = await run([bunExe(), "test", "--useJSThreads", "--parallel=2", String(dir)]);
    expect(result).toMatchObject({ stderr: expect.stringContaining("worker crashed: exit code 1"), exitCode: 1 });
  });

  test("keeps a failure for low coverage, on a Thread", async () => {
    using dir = tempDir("threads-same-thread", {
      "bunfig.toml": "[test]\ncoverageThreshold = 1.0",
      "lib.js": "export function unused() {\n  return 1;\n}",
      "a.test.js": `import "./lib.js";
        test("leaves a Thread that is exiting", () => {
          const state = { isExiting: 0 };
          process.on("exit", () => {
            Atomics.store(state, "isExiting", 1);
            Atomics.notify(state, "isExiting");
            while (!process.exitCode) Bun.sleepSync(1);
            console.error("exits with 0");
            process.exit(0);
          });
          new Thread(() => process.exit(0));
          Atomics.wait(state, "isExiting", 0);
        });`,
    });
    const result = await run([bunExe(), "test", `--cwd=${dir}`, "--useJSThreads", "--coverage"]);
    expect(result).toMatchObject({ stderr: expect.stringMatching(/1 pass\s+0 fail[^]*exits with 0/), exitCode: 1 });
  });
});

test.concurrent("a timeout that an ended Thread has dropped does not put off the exit with 13", async () => {
  const source = `new Thread(() => void AbortSignal.timeout(1e6)).join(); await new Promise(() => {});`;
  expect(await runProgram({ "main.mjs": source })).toMatchObject({ exitCode: 13 });
});

// A result that arrives while the Thread is closing its event loop keeps it alive, beside the heir of that loop.
test.concurrent("an heir gets its results although its Thread has an event loop again", async () => {
  const source = `
    import { Database } from "bun:sqlite";
    for (let round = 0, wasBesideHeir = false; round < 8 && !wasBesideHeir; round++) {
      const [first, second, resumed, pulled, restarted] = Array.from({ length: 5 }, () => Promise.withResolvers());
      const word = { hasReturned: 0, mayRestart: 0 };
      let response;
      const thread = new Thread(() => {
        // The checkpoint makes the closing slow.
        globalThis.db = new Database(import.meta.dir + "/" + round);
        db.run("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE a AS SELECT zeroblob(1e7)");
        async function pull(controller) {
          using _ = setInterval(Object, 1e6);
          pulled.resolve(Thread.current);
          controller.enqueue(await second.promise);
          controller.close();
        }
        response = new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
        first.promise.then(async () => {
          resumed.resolve(Thread.current);
          await Atomics.waitAsync(word, "mayRestart", 0).value;
          using _ = setInterval(Object, 1e6);
          setImmediate(restarted.resolve);
          await text;
        });
        Atomics.store(word, "hasReturned", 1), Atomics.notify(word, "hasReturned");
      });
      Atomics.wait(word, "hasReturned", 0);
      Bun.sleepSync(2 ** (round % 4));
      first.resolve();
      const hasStayed = (await resumed.promise) === thread;
      const text = response.text();
      wasBesideHeir = (await pulled.promise) !== thread && hasStayed;
      Atomics.store(word, "mayRestart", 1), Atomics.notify(word, "mayRestart");
      await restarted.promise;
      second.resolve(Buffer.from("ok"));
      if ((await text) !== "ok") throw new Error("wrong body");
    }
    console.log("ok");`;
  expect(await runProgram({ "main.mjs": source })).toEqual(ok);
});

test.concurrent("the database of a Thread that only awaits is checkpointed at exit", async () => {
  using dir = tempDir("threads-same-thread", {
    "main.mjs": `
      import { Database } from "bun:sqlite";
      new Thread(async () => {
        globalThis.db = new Database(import.meta.dir + "/a.db");
        db.run("PRAGMA journal_mode = WAL; CREATE TABLE a AS SELECT randomblob(1000000)");
        await new Promise(() => console.log("ok"));
      });`,
  });
  expect(await run([bunExe(), "--useJSThreads", join(String(dir), "main.mjs")])).toEqual(ok);
  expect(statSync(join(String(dir), "a.db")).size).toBeGreaterThan(1e6);
});

test.concurrent("a test run fails for a rejection that is left beside a reaction of a Thread", async () => {
  using dir = tempDir("threads-same-thread", {
    "a.test.js": `
      test("leaks", async () => {
        const { promise, resolve } = Promise.withResolvers();
        await new Promise(added => new Thread(() => [promise.then(() => Bun.sleepSync(5)), added()][0]));
        resolve();
        Promise.reject(new Error("leaked"));
      });`,
  });
  expect(await run([bunExe(), "test", "--useJSThreads", String(dir)])).toMatchObject({
    stderr: expect.stringContaining("error: leaked"),
    exitCode: 1,
  });
});

// A program cannot see that an error has been put off or that its deadline has passed, hence the sleeps.
describe.concurrent("an error that is put off for a Thread that computes", () => {
  const start = `
    import { isMainThread, Worker, workerData } from "node:worker_threads";
    const words = workerData ?? new Int32Array(new SharedArrayBuffer(12));
    const [added, putOff, stop] = words.keys();
    const open = word => (Atomics.store(words, word, 1), Atomics.notify(words, word));
    const wait = word => Atomics.wait(words, word, 0);
    const compute = () => { while (!Atomics.load(words, stop)); };
    const fail = () => { throw new Error("lea" + "ked"); };
    function send() {
      const { promise, resolve } = Promise.withResolvers();
      new Thread(() => { promise.then(() => {}); open(added); compute(); });
      wait(added);
      resolve();
    }
    function leak(afterwards = () => open(putOff)) {
      send();
      Promise.try(fail);
      setImmediate(setImmediate, afterwards);
    }`;
  const reported = { stderr: expect.stringContaining("error: leaked"), exitCode: 1 };
  const shown = { stderr: expect.stringMatching(/^error: (.*Error: )?leaked/m), exitCode: 1 };
  const warning = /^warn: An error is unhandled.*\r?\nError: leaked\r?\n +at /;

  test.each([
    "leak()",
    "new Thread(leak)",
    "new Thread(leak).join()",
    "send(); new Thread(fail)",
    "new Thread(() => { send(); new Thread(fail); })",
    "await new Promise(started => setImmediate(() => new Thread(() => (started(), compute())))); Promise.try(fail)",
    "leak(async () => { for (;;) await new Promise(resolve => setImmediate(() => new Thread(resolve))); })",
  ])("is reported at the deadline after %s", async main => {
    expect(await runProgram({ "main.mjs": start + main }, shortDeadline)).toMatchObject(reported);
  });

  test("does not put off the natural end", async () => {
    const main = `process.on("unhandledRejection", () => console.log("ok")); leak(() => open(stop));`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  // The program goes on when its stdin ends, which is once it has printed the warning.
  async function runPastWarning(main: string, env = {}, flags: string[] = []) {
    const release = `new Thread(() => (require("node:fs").readFileSync(0), open(stop)));`;
    using dir = tempDir("threads-same-thread", { "main.mjs": start + release + main });
    const cmd = [bunExe(), "--useJSThreads", ...flags, join(String(dir), "main.mjs")];
    await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stdin: "pipe", stderr: "pipe" });
    let stderr = "";
    for await (const chunk of proc.stderr) if (warning.test((stderr += Buffer.from(chunk)))) proc.stdin.end();
    expect(stderr).toMatch(warning);
    return { stdout: (await proc.stdout.text()).trim(), stderr, exitCode: await proc.exited };
  }

  describe.each([
    ["is fatal", "", reported],
    ["is heard", `process.on("unhandledRejection", () => console.log("ok"));`, { stdout: "ok", exitCode: 0 }],
  ])("is a warning until its thread goes on, and then %s", (_, listen, expected) => {
    test.each([
      "leak(() => new Thread(wait, stop).join())",
      "leak(compute)",
      "new Thread(leak, () => wait(stop)).join()",
    ])("%s", async main => {
      expect(await runPastWarning(listen + main, { BUN_JSC_jsThreadErrorDeadline: "300" })).toMatchObject(expected);
    });
  });

  test.each([
    "const it = Promise.try(fail); box.resolve([it]);",
    "const it = Promise.withResolvers(); box.resolve([it.promise]); setTimeout(() => it.resolve(Promise.try(fail)), 1100);",
  ])("can be handled by another thread after the warning: %s", async hand => {
    const main = `
      const box = Promise.withResolvers();
      new Thread(() => [box.promise.then(([it]) => (compute(), it.catch(() => console.log("ok")))), open(added)][0]);
      wait(added);
      ${hand}`;
    expect(await runPastWarning(main)).toMatchObject({ stdout: "ok", exitCode: 0 });
  });

  const receive = `
    const [a, b] = [1, 2].map(() => Promise.withResolvers());
    function receive({ promise }, then) {
      Atomics.store(words, added, 0);
      new Thread(() => [promise.then(then), open(added)][0]);
      wait(added);
    }`;

  test.each([
    ["Promise.try(fail)", ["--unhandled-rejections=warn-with-error-code"]],
    ["(new Bun.ModuleGraph(), new Thread(fail))", []],
  ])("gets the long wait: %s %j", async (error, flags) => {
    const main = `${receive}
      receive(a, ([it]) => (compute(), (it.asyncJoin?.() ?? it).catch(() => console.log("ok"))));
      a.resolve([${error}]);`;
    expect(await runPastWarning(main, {}, flags)).toMatchObject({ stdout: "ok", exitCode: 0 });
  });

  test("waits for a handler that has to wait for a database", async () => {
    const main = `${receive}
      const db = new (require("bun:sqlite").Database)();
      new Thread(() => db.transaction(() => (open(putOff), wait(stop), Bun.sleepSync(100)))());
      wait(putOff);
      receive(a, ([it]) => (open(stop), db.run("SELECT 1"), it.catch(() => console.log("ok"))));
      a.resolve([Promise.try(fail)]);`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  test.each([
    ["Bun.sleep(100)", 100000],
    ["new Promise(() => setInterval(() => {}, 1000))", 300],
  ])("and a test waits for a late matcher on %s", async (promise, timeout) => {
    const source = `${receive}
      test("own", () => { receive(a, b.resolve); b.promise.then(() => void expect(${promise}).resolves.toBe(1)); a.resolve(); }, ${timeout});`;
    expect(await runTests(source, noDeadline)).toMatchObject({ failed: ["own"], exitCode: 1 });
  });

  test.each(["process.exit(0)", "process.exit()"])(
    "and a failed run stays so at a %s while a hook waits",
    async exit => {
      const source = `test("own", fail); afterAll(() => { send(); setTimeout(() => ${exit}, 1); });`;
      expect(await runTests(source, noDeadline)).toEqual({ failed: ["own"], isShown: true, exitCode: 1 });
    },
  );

  test.each(["beforeAll", "beforeEach"])("can be handled by the test after a %s", async hook => {
    const source = `
      let it;
      ${hook}(() => { send(); it = Bun.sleep(1).then(fail); });
      test("own", () => (open(stop), expect(it).rejects.toThrow("lea" + "ked")));`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: [], isShown: false, exitCode: 0 });
  });

  test.each([
    `receive(a, fail); a.resolve();`,
    `receive(a, () => b.reject(new Error("lea" + "ked"))); a.resolve();`,
    `receive(a, () => (Bun.sleepSync(20), b.resolve())); b.promise.then(fail); a.resolve();`,
    `beforeAll(() => { receive(a, () => (Bun.sleepSync(20), fail())); a.resolve(); });`,
    `let n = 0; beforeEach(() => { if (!n++) receive(a, () => (Bun.sleepSync(20), fail())), a.resolve(); });`,
  ])("is not hidden by a retry after %s", async before => {
    const source = `${receive} ${before} test("innocent", () => Bun.sleep(200), { retry: 1 });`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: [], isShown: true, exitCode: 1 });
  });

  test.each([
    ["afterEach(cleanUp);", ""],
    ["", "onTestFinished(cleanUp);"],
  ])("and a test waits only after %s%s", async (before, inside) => {
    const source = (leak: string) => `${receive}
      import { afterEach, onTestFinished, test } from "bun:test";
      let timer;
      const cleanUp = () => clearTimeout(timer);
      ${before}
      test("own", () => { ${inside} receive(a, () => (Bun.sleepSync(20), b.resolve())); ${leak}; a.resolve(); timer = setTimeout(fail, 1); });`;
    expect(await runTests(source(""), noDeadline)).toEqual({ failed: [], isShown: false, exitCode: 0 });
    expect(await runTests(source("b.promise.then(fail)"), noDeadline)).toEqual({
      failed: [],
      isShown: true,
      exitCode: 1,
    });
  });

  test("is a warning while the test runner is blocked", async () => {
    const main = `test("own", () => { new Thread(() => void setImmediate(fail)); wait(stop); });`;
    using dir = tempDir("threads-same-thread", { "a.test.js": start + main });
    const cmd = [bunExe(), "test", "--useJSThreads", String(dir)];
    await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...shortDeadline }, stderr: "pipe" });
    let stderr = "";
    for await (const chunk of proc.stderr) if ((stderr += Buffer.from(chunk)).includes("leaked")) break;
    expect(stderr).toMatch(/^warn: An error is unhandled.*\r?\nError: leaked/m);
  });

  describe.each(["process", "Worker"])("in an exit listener of a %s is a warning", group => {
    test.each(["", "process.exit(0)", "new Thread(() => process.exit(0))"])("%j", async exit => {
      const main = `${receive}
        if (${group === "Worker"} && isMainThread) new Worker(import.meta.filename);
        else {
          new Thread(() => {}).join();
          process.on("exit", () => {
            a.promise.then(() => {});
            new Thread(() => (a.resolve(), Promise.try(fail), setImmediate(setImmediate, open, stop)));
            compute();
          });
          ${exit};
        }`;
      expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toMatchObject({
        stderr: expect.stringMatching(warning),
        exitCode: 0,
      });
    });
  });

  test("outlives the Bun.ModuleGraph in whose callback it was put off", async () => {
    const main = `${receive}
      const graph = new Bun.ModuleGraph();
      process.on("unhandledRejection", b.resolve);
      a.promise.then(fail);
      send();
      const answer = async (_, response) => (a.resolve(), await Bun.sleep(1), response.end());
      const server = graph.run(() => require("node:http").createServer(answer).listen(0));
      await new Promise(resolve => server.once("listening", resolve));
      await fetch("http://localhost:" + server.address().port, { keepalive: false });
      graph.dispose();
      open(stop);
      const timer = setInterval(() => {}, 1000);
      await b.promise;
      clearInterval(timer);
      console.log("ok");`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  describe.each(["new Thread(last)", "new Thread(() => {}).join(), last()"])("in the last timer of %s", call => {
    const runWith = (listener: string, last: string) => {
      const main = `process.on("unhandledRejection", async () => { await null; ${listener} }); const last = () => { ${last} }; ${call}`;
      return runProgram({ "main.mjs": start + main });
    };
    test("gets its listener's timer", async () => {
      expect(await runWith(`await Bun.sleep(1); console.log("ok")`, "setTimeout(() => Promise.try(fail), 20)")).toEqual(
        ok,
      );
    });
    test("does not keep the thread for good", async () => {
      const again = "setTimeout(() => Promise.try(fail), 1)";
      expect(await runWith(again, `${again}; console.log("ok")`)).toEqual({
        ...ok,
        stderr: expect.stringContaining("warn: A thread that only unhandled rejections"),
      });
    });
  });

  test("is a warning if the maker of its promise blocks before it arrives", async () => {
    const main = `${receive}
      a.promise.then(() => setImmediate(setImmediate, () => (open(putOff), wait(stop))));
      new Thread(() => (a.resolve(), b.reject(new Error("lea" + "ked")), wait(putOff)));`;
    expect(await runPastWarning(main, shortDeadline)).toMatchObject(reported);
  });

  test("fails an isolated file as the last of many failures", async () => {
    const source = `${start} test("own", async () => {
      new Thread(() => {
        const failed = Array.from({ length: 17 }, () => [new Thread(fail), Bun.sleepSync(5)][0]);
        for (const thread of failed.slice(0, 16)) try { thread.join(); } catch {}
        open(putOff), wait(stop);
      });
      wait(putOff);
      await Bun.sleep(50);
    });`;
    using dir = tempDir("threads-same-thread", { "a.test.js": source, "b.test.js": "" });
    const files = ["a", "b"].map(name => join(String(dir), name + ".test.js"));
    const { stderr, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--isolate", ...files]);
    // Only a join could tell that the last one has failed before the file ends.
    expect(exitCode).toBe(stderr.includes("error: leaked") ? 1 : 0);
  });

  test("is a warning if its Worker's parent ends", async () => {
    const main = `if (isMainThread) new Worker(import.meta.filename, { workerData: words }).unref(), wait(putOff); else leak();`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toMatchObject({
      stderr: expect.stringMatching(warning),
      exitCode: 0,
    });
  });

  // The warning comes after 5 seconds.
  test.each([
    ["run", "Promise.try(fail).then(a.resolve)"],
    ["run", "new Thread(() => void setInterval(() => {}, 1e6)); Promise.try(fail)"],
    ["test", "new Thread(() => void setInterval(() => {}, 1e6)); new Thread(fail).asyncJoin()"],
  ])(
    "is not held up silently by a join that cannot end: bun %s, %s",
    async (command, error) => {
      const main = `${receive} ${error}; new Thread(() => (setInterval(() => {}, 1e6).unref(), a.promise)).join();`;
      using dir = tempDir("threads-same-thread", { "a.test.js": start + main });
      await using proc = Bun.spawn({
        cmd: [bunExe(), command, "--useJSThreads", join(String(dir), "a.test.js")],
        env: bunEnv,
        stderr: "pipe",
      });
      let stderr = "";
      for await (const chunk of proc.stderr) if ((stderr += Buffer.from(chunk)).includes("instead of join()")) break;
      expect(stderr).toContain("warn: join() is waiting for a Thread that only awaits");
    },
    60_000,
  );

  test("keeps only the start of a long text", async () => {
    const main = `
      new Thread(() => (send(), Promise.reject(Buffer.alloc(1e6, "x").toString()), setImmediate(setImmediate, () => (open(putOff), wait(stop)))));
      wait(putOff);
      process.exit();`;
    const { stderr, exitCode } = await runProgram({ "main.mjs": start + main }, noDeadline);
    expect(stderr.length).toBeWithin(2000, 3000);
    expect(exitCode).toBe(1);
  });

  test.each([
    `receive(a, fail); a.resolve(); test.todo("innocent", () => Bun.sleep(200).then(() => Promise.reject()));`,
    `import { test } from "vitest"; test("own", async t => { await new Promise(leak); open(stop); t.skip(); });`,
    `import { test } from "node:test"; test("own", async t => { await new Promise(leak); open(stop); t.skip(); });`,
    `test("own", () => new Promise(() => leak(() => process.exit(0))));`,
    `test("own", () => {}); afterAll(() => { send(); setTimeout(() => (setTimeout(() => process.exit(0), 1), fail()), 1); });`,
  ])("fails the run of %s", async source => {
    expect(await runTests(receive + source, noDeadline, ["--todo"])).toMatchObject({ isShown: true, exitCode: 1 });
  });

  test.each([
    `let it; afterEach(() => (open(stop), it.asyncJoin().catch(() => {}))); test("own", () => new Promise(done => setImmediate(() => (it = new Thread(() => (done(), compute(), fail()))))));`,
    `test("own", t => { Promise.try(fail); t.skip(); });`,
    `import { aroundAll } from "vitest"; aroundAll(run => (Atomics.store(words, added, 0), send(), run())); test("own", () => void open(stop));`,
    `test("own", () => { expect.assertions(1); b.promise.then(() => expect(1).toBe(1)); a.resolve(); });`,
    `test("own", t => new Promise(() => { b.promise.then(() => t.skip()); a.resolve(); }));`,
    `test.fails("own", () => { b.promise.then(() => (process.exitCode = 0)); a.resolve(); fail(); });`,
  ])("and the wait does not fail %s", async body => {
    const source = `import { afterEach, expect, test } from "vitest"; ${receive} receive(a, b.resolve); ${body}`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: [], isShown: false, exitCode: 0 });
  });

  test("can be retried by its own test", async () => {
    const source = `${receive}
      let attempts = 0;
      test("earlier", () => { receive(b, () => {}); b.resolve(); });
      test("own", () => {
        if (attempts++) return;
        // The end of a test does not wait for a Thread that has already failed, so it must fail later.
        receive(a, () => (compute(), fail()));
        a.resolve();
        setImmediate(open, stop);
      }, { retry: 1 });`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: [], isShown: true, exitCode: 0 });
  });

  // The failure is only a queued task when the test ends, so that test is not retried.
  test("fails the run if the Thread fails before its test with retries ends", async () => {
    const source = `${receive}
      let attempts = 0;
      test("own", () => {
        if (attempts++) return;
        receive(a, () => (open(putOff), fail()));
        a.resolve();
        wait(putOff);
        // This one only gets the native thread when the other has failed.
        new Thread(open, stop);
        wait(stop);
      }, { retry: 1 });`;
    const env = {
      ...noDeadline,
      BUN_JSC_jsThreadCarriers: "1",
      BUN_JSC_jsThreadSpareCarriers: "0",
      BUN_JSC_jsThreadTimeSlice: "10000000",
    };
    expect(await runTests(source, env)).toEqual({ failed: [], isShown: true, exitCode: 1 });
  });

  test.each(["await it.terminate()", ""])("in a Worker is cut off silently by a test's %j", async end => {
    const source = `
      if (!isMainThread) leak();
      else test("own", async () => { const it = new Worker(import.meta.filename, { workerData: words }); wait(putOff); ${end} });`;
    using dir = tempDir("threads-same-thread", { "a.test.js": start + source });
    expect(await run([bunExe(), "test", "--useJSThreads", String(dir)], noDeadline)).toMatchObject({
      stderr: expect.not.stringContaining("leaked"),
      exitCode: 0,
    });
  });

  test.each([
    `const it = new Worker(import.meta.filename); await warned; await it.terminate();`,
    `new Worker(import.meta.filename);`,
    `new Bun.ModuleGraph({ onError() {} }).run(() => new Thread(leak, () => wait(stop)));`,
    `let job; new Thread(() => ((job = Promise.withResolvers()), a.promise.then(() => {}), open(added), wait(stop))); wait(added); a.resolve(); job.reject(new Error("lea" + "ked"));`,
  ])("fails a test run once it has been warned of: %s", async body => {
    const source = `${receive}
      if (!isMainThread) leak(() => wait(stop));
      else test("own", async () => { const warned = Bun.stdin.text(); ${body} await warned; }, 100000);`;
    using dir = tempDir("threads-same-thread", { "a.test.js": start + source });
    const env = { ...bunEnv, BUN_JSC_jsThreadErrorDeadline: "300" };
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--useJSThreads", String(dir)],
      env,
      stdin: "pipe",
      stderr: "pipe",
    });
    let stderr = "";
    for await (const chunk of proc.stderr) if ((stderr += Buffer.from(chunk)).includes("leaked")) proc.stdin.end();
    expect(stderr).toMatch(/warn: An error is unhandled[^]* 1 error/);
    expect(await proc.exited).toBe(1);
  });

  test.each(["() => {}", "() => Bun.sleep(1)"])("does not fail the next test after afterEach(%s)", async hook => {
    const source = `
      // The wait after the hook does not cover a Thread that has already failed, so it must fail later.
      const release = () => void setImmediate(setImmediate, open, stop);
      afterEach(() => (${hook})()?.then(release) ?? release());
      test("own", () => ${onThread(`() => { done(); compute(); fail(); }`)});
      // Long enough to get the blame if the runner does not wait.
      test("next", () => Bun.sleep(200));`;
    expect(await runTests(source, noDeadline)).toEqual({
      failed: expect.not.arrayContaining(["next"]),
      isShown: true,
      exitCode: 1,
    });
  });

  test("can be joined by a busy starter after an isolated file", async () => {
    const source = `test("own", () => {
      new Thread(() => {
        const it = new Thread(() => (setImmediate(open, putOff), fail()));
        wait(putOff), Bun.sleepSync(150);
        try { it.join(); } catch {}
      });
      wait(putOff);
    });`;
    expect(await runTests(source, noDeadline, ["--isolate"])).toEqual({ failed: [], isShown: false, exitCode: 0 });
  });

  test.each([[["--isolate=modules"]], [["--parallel=2", "--no-isolate"]]])(
    "fails the run after a slow file with %j",
    async flags => {
      const slow = `${start} ${receive} receive(a, () => Bun.sleepSync(300));`;
      using dir = tempDir("threads-same-thread", {
        "a.test.js": `${slow} a.resolve(); test("slow", () => {});`,
        "b.test.js": `${slow} test("own", () => new Promise(done => new Thread(() => (a.resolve(), Promise.try(fail), setTimeout(done, 1)))));`,
      });
      const files = ["a", "b"].map(name => join(String(dir), name + ".test.js"));
      const env = { ...noDeadline, BUN_TEST_PARALLEL_SCALE_MS: "1000000" };
      expect(await run([bunExe(), "test", "--useJSThreads", ...flags, ...files], env)).toMatchObject(reported);
    },
  );

  test("can be handled by its own thread after every deadline", async () => {
    const main = `
      const [ask, reply] = [1, 2].map(() => Promise.withResolvers());
      new Thread(() => [ask.promise.then(() => { while (!Atomics.load(words, putOff)); reply.resolve(); }), open(added)][0]);
      wait(added);
      const it = Promise.try(fail);
      ask.resolve();
      setImmediate(setImmediate, () => (open(putOff), compute(), Bun.sleepSync(600)));
      await reply.promise;
      await it.catch(() => console.log("ok"));`;
    expect(await runPastWarning(main, shortDeadline)).toMatchObject({ stdout: "ok", exitCode: 0 });
  });

  test("is printed although the other warnings are used up", async () => {
    const main = `
      send();
      for (let i = 0; i < 21; i++) Promise.reject("earlier"), await new Promise(setImmediate);
      Promise.try(fail);
      setImmediate(setImmediate, () => wait(stop));`;
    using dir = tempDir("threads-same-thread", { "main.mjs": start + main });
    const cmd = [bunExe(), "--useJSThreads", join(String(dir), "main.mjs")];
    await using proc = Bun.spawn({ cmd, env: { ...bunEnv, BUN_JSC_jsThreadErrorDeadline: "100" }, stderr: "pipe" });
    let stderr = "";
    for await (const chunk of proc.stderr) if ((stderr += Buffer.from(chunk)).includes("Error: leaked")) break;
    expect(stderr).toContain("Error: leaked");
  });

  test("does not keep its Thread once it is handled", async () => {
    const main = `
      await new Thread(() => { send(); const it = Promise.try(fail); setTimeout(() => it.catch(() => {}), 1); }).asyncJoin();
      open(stop);
      console.log("ok");`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  test.each(["run()", "new Thread(run)"])("is heard in the store that it was rejected in: %s", async call => {
    const main = `
      const storage = new (require("node:async_hooks").AsyncLocalStorage)();
      process.on("unhandledRejection", () => console.log(storage.getStore()?.name));
      function run() {
        send();
        storage.run({ name: "first" }, () => void Promise.try(fail));
        Promise.try(fail);
        storage.run({ name: "last" }, () => void Promise.try(fail));
        setImmediate(setImmediate, () => (Bun.gc(true), open(stop)));
      }
      ${call};`;
    const stdout = "first\nundefined\nlast";
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual({ ...ok, stdout });
  });

  describe.each(["process", "Worker"])("ends its %s", group => {
    const [printed, deadlock] = [/^error: .*leaked/m, /^Error: leaked[^]*^error: Deadlock/m];
    test.each([
      [
        "new Promise(it => setImmediate(() => new Thread(it))).then(fail); new Thread(compute); await new Promise(() => {})",
        printed,
      ],
      [
        "setInterval(() => {}, 1000); const it = Promise.withResolvers(); it.promise.then(fail); new Thread(() => (Bun.sleepSync(20), it.resolve())).join(); await new Promise(() => {})",
        printed,
      ],
      [
        "setInterval(() => {}, 1000); new Promise(it => setImmediate(() => new Thread(it))).then(() => (new Thread(Bun.sleepSync, 5).join(), fail())); await new Promise(() => {})",
        printed,
      ],
      ["new Thread(leak, () => (open(putOff), wait(stop))); wait(putOff); process.exit(0)", printed],
      ["new Thread(leak, () => (open(putOff), compute())); wait(putOff); process.reallyExit(0)", printed],
      ["new Thread(() => (wait(putOff), process.exit())); leak(() => (open(putOff), compute()))", printed],
      ["new Thread(() => (send(), startFailing(() => (open(stop), block())))); wait(stop); process.exit(0)", printed],
      ["new Thread(leak, () => (open(putOff), block())); wait(putOff); try { process.exit('bad'); } catch {}", printed],
      ["send(); startFailing(() => (open(stop), new Thread(block).join()))", deadlock],
      [
        "const it = new Thread(() => (send(), startFailing(() => open(stop)))); it.join(); new Thread(block).join()",
        /^Error: leaked[^]*^error: /m,
      ],
      ["leak(() => (open(stop), new Thread(block).join()))", deadlock],
      ["new Thread(leak, () => (open(stop), block())).join()", deadlock],
      // A message could still wake an idle Worker.
      ...(group === "process" ? [["new Thread(leak, () => (open(stop), block()))", deadlock] as const] : []),
    ])("%s", async (body, text) => {
      const main = `
        const block = () => Atomics.wait({ x: 0 }, "x", 0);
        function startFailing(afterwards) {
          new Thread(() => (queueMicrotask(() => open(putOff)), fail()));
          wait(putOff);
          setTimeout(setTimeout, 1, afterwards, 1);
        }
        if (${group === "Worker"} && isMainThread) {
          new Worker(import.meta.filename).on("error", it => console.error("error: " + it.message)).on("exit", process.exit);
        } else {
          process.on("exit", code => require("node:fs").writeSync(1, "exit " + code));
          ${body};
        }`;
      expect(await runProgram({ "main.mjs": start + main })).toEqual({
        stdout: "exit 1",
        stderr: expect.stringMatching(text),
        exitCode: 1,
      });
    });
  });

  describe("in a pool whose workers never wait", () => {
    const pool = `
      const jobs = [], lock = new Lock();
      for (let i = 0; i < 2; i++) new Thread(() => { while (!Atomics.load(words, stop)) lock.hold(() => jobs.shift())?.(); });
      const job = then => { const { promise, resolve } = Promise.withResolvers(); return [promise.then(then), lock.hold(() => jobs.push(resolve))][0]; };`;

    test("is fatal", async () => {
      const main = `${pool} job(fail).then(() => open(stop));`;
      expect(await runProgram({ "main.mjs": start + main }, shortDeadline)).toMatchObject(reported);
    });

    test("is heard while they run", async () => {
      const main = `${pool}
        let left = 500;
        process.on("unhandledRejection", () => --left || (console.log("ok"), open(stop)));
        for (let i = 0; i < 500; i++) job(fail);`;
      expect(await runProgram({ "main.mjs": start + main })).toMatchObject({ stdout: "ok", exitCode: 0 });
    });

    test("reaches the parent of a Worker", async () => {
      const main = `
        if (isMainThread) new Worker(import.meta.filename).on("error", it => console.log(it.message));
        else { ${pool} job(fail); }`;
      const heard = { stdout: "leaked", exitCode: 0 };
      expect(await runProgram({ "main.mjs": start + main }, shortDeadline)).toMatchObject(heard);
    });

    test("fails its own tests", async () => {
      const source = `${pool}
        const dangle = () => new Promise(done => void job(() => (done(), fail())));
        test("first", dangle);
        for (let i = 0; i < 3; i++) test("innocent", () => job());
        test("later", dangle);
        test("innocent", () => job());`;
      expect(await runTests(source, shortDeadline)).toEqual({ failed: ["first", "later"], isShown: true, exitCode: 1 });
    });
  });

  test.each(["warn", "none"])("is not fatal with --unhandled-rejections=%s", async mode => {
    using dir = tempDir("threads-same-thread", {
      "main.mjs": `${start} leak(() => (Bun.sleepSync(1600), open(stop), console.log("ok")));`,
    });
    const cmd = [bunExe(), "--useJSThreads", `--unhandled-rejections=${mode}`, join(String(dir), "main.mjs")];
    expect(await run(cmd)).toMatchObject({ stdout: "ok", exitCode: 0 });
  });

  test.each([
    ["bun", "uncaughtException", 1],
    ["strict", "unhandledRejection", 1],
    ["strict", "uncaughtException", 0],
    ["throw", "uncaughtException", 0],
  ])("in mode %s with a listener for %s, exits with %d", async (mode, event, exitCode) => {
    const main = `process.on("${event}", () => {}); new Thread(leak, () => (open(putOff), wait(stop))); wait(putOff); process.exit(0);`;
    using dir = tempDir("threads-same-thread", { "main.mjs": start + main });
    const flags = mode === "bun" ? [] : [`--unhandled-rejections=${mode}`];
    expect(await run([bunExe(), "--useJSThreads", ...flags, join(String(dir), "main.mjs")])).toMatchObject({
      stderr: expect.stringContaining("Error: leaked"),
      exitCode,
    });
  });

  test("lets a top-level await end if it is the main thread's own", async () => {
    const main = `leak(() => open(stop)); await Bun.sleep(100); console.log("ok");`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual({ ...reported, stdout: "ok" });
  });

  test("leaves toThrow() in a Worker alone", async () => {
    const main = `
      if (isMainThread) new Worker(import.meta.filename);
      else send(), require("bun:test").expect(async () => fail()).toThrow("leaked"), open(stop), console.log("ok");`;
    expect(await runProgram({ "main.mjs": start + main })).toEqual(ok);
  });

  test("does not starve timers under steady traffic", async () => {
    const main = `
      const box = { resolve: null };
      process.on("unhandledRejection", () => {});
      setInterval(() => Atomics.exchange(box, "resolve", null)?.(), 1);
      new Thread(() => {
        let [steps, inRow, most] = [0, 0, 0];
        setInterval(() => (inRow = 0), 1);
        (function step() {
          most = Math.max(most, ++inRow);
          if (++steps === 200) console.log(most < 20 ? "ok" : most), process.exit();
          const { promise, resolve } = Promise.withResolvers();
          promise.then(step);
          for (Atomics.store(box, "resolve", resolve); Bun.peek.status(promise) === "pending"; ) Bun.sleepSync(1);
          Bun.sleepSync(1);
          Promise.reject(1);
        })();
      });`;
    expect(await runProgram({ "main.mjs": main })).toEqual(ok);
  });

  const endings = [
    ["process", "root", "process.exit()", shown],
    ["process", "Thread", "process.exit()", shown],
    ["process", "Thread", "process.kill(process.pid)", { exitCode: isWindows ? 1 : 143 }],
    ["Worker", "root", "process.exit()", shown],
    ["Worker", "Thread", "process.exit()", shown],
    ["Worker", "parent", "worker.terminate()", { stderr: expect.stringMatching(warning), exitCode: 0 }],
    ["Worker", "parent", "process.exit(7)", { exitCode: 7 }],
  ] as const;
  test.each(
    endings.flatMap(row => (row[1] === "root" ? ["Thread"] : ["Thread", "root"]).map(it => [it, ...row] as const)),
  )("on a %s of a %s, when a %s calls %s", async (rejecter, group, ender, ending, expected) => {
    const endOn = (thread: string) => (thread === ender ? `wait(putOff); ${ending};` : "");
    const main = `
      if (${group === "Worker"} && isMainThread) {
        const worker = new Worker(import.meta.filename, { workerData: words });
        ${endOn("parent")}
      } else {
        new Thread(() => { ${endOn("Thread")} });
        ${rejecter === "root" ? "leak()" : "new Thread(leak)"};
        ${endOn("root")}
      }`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toMatchObject(expected);
  });

  test.each(["leak(() => process.exit(0))", "new Thread(leak, () => process.exit(0))"])(
    "gets ahead of %s",
    async main => {
      expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toMatchObject(reported);
    },
  );

  test.each([
    [
      "a failure that a Thread has put off",
      `new Thread(() => { send(); new Thread(fail); setTimeout(open, 200, putOff); }); wait(putOff); process.exit(0);`,
      { stderr: expect.stringMatching(/error: leaked|has failed/) },
    ],
    [
      "an exit after the warning",
      `process.on("unhandledRejection", () => process.exit(42)); leak(() => (Bun.sleepSync(1500), process.exit(0)));`,
      { exitCode: 42 },
    ],
    [
      "the last callback",
      `const { promise, resolve } = Promise.withResolvers(); new Thread(async () => await promise); process.once("beforeExit", () => (resolve(), Bun.sleepSync(100), Promise.try(fail)));`,
      reported,
    ],
    [
      "an exit in a listener for exceptions",
      `process.on("uncaughtException", () => process.exit(42)); send(); new Thread(fail); new Thread(fail);`,
      { exitCode: 42 },
    ],
    [
      "an exit in a listener for rejections",
      `let code = 42; process.on("unhandledRejection", () => process.exit(code++)); leak(() => Promise.try(fail));`,
      { exitCode: 42 },
    ],
  ])("is not lost or repeated: %s", async (_, main, expected) => {
    expect(await runProgram({ "main.mjs": start + main })).toMatchObject(expected);
  });

  test.each(["process", "Worker"])("reaches the listeners at the natural end of a %s", async group => {
    const main = `
      if (${group === "Worker"} && isMainThread) new Worker(import.meta.filename);
      else {
        const { promise, resolve } = Promise.withResolvers();
        new Thread(async () => await promise);
        process.on("unhandledRejection", () => require("node:fs").writeSync(1, "ok"));
        process.once("beforeExit", () => (resolve(), Bun.sleepSync(100), Promise.try(fail)));
      }`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  test("has its listener's jobs run on a Thread that awaits an import()", async () => {
    const main = `
      globalThis.loaded = Promise.withResolvers();
      process.on("unhandledRejection", async () => (await null, loaded.resolve()));
      await new Thread(async () => { await import("./slow.mjs"); console.log("ok"); }).join();`;
    const slow = "setTimeout(() => Promise.reject(), 1); await loaded.promise;";
    expect(await runProgram({ "main.mjs": main, "slow.mjs": slow })).toEqual(ok);
  });

  test("is handled by a Thread that awaits an import()", async () => {
    const main = `
      const box = Promise.withResolvers();
      globalThis.loaded = Promise.withResolvers();
      await new Promise(started => ((globalThis.started = started), import("./slow.mjs")));
      new Thread(async () => {
        box.promise.then(([rejected]) => (Bun.sleepSync(5), rejected.catch(loaded.resolve)));
        setImmediate(open, added);
        await import("./slow.mjs");
        console.log("ok");
      });
      await Atomics.waitAsync(words, added, 0).value;
      await Bun.sleep(20);
      box.resolve([Promise.try(fail)]);`;
    expect(
      await runProgram({ "main.mjs": start + main, "slow.mjs": "started(); await loaded.promise;" }, noDeadline),
    ).toEqual(ok);
  });

  // The Thread's task for the deferred failure finds a fatal reaction due, and takes more tasks while it waits for its turn to exit.
  test("does not run twice beside an exit", async () => {
    const main = `
      const [sent, blocking, fatal, first] = [1, 2, 3, 4].map(() => Promise.withResolvers());
      const state = { step: 0 };
      const reach = step => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
      const until = step => { while (Atomics.load(state, "step") < step) Bun.sleepSync(1); };
      process.on("exit", () => (reach(4), Bun.sleepSync(300)));
      sent.promise.then(() => {});
      new Thread(() => new Promise(() => {}));
      new Thread(() => {
        blocking.promise.then(() => (reach(3), Atomics.wait(state, "step", 3)));
        fatal.promise.then(fail);
        first.promise.then(() => (reach(1), until(2)));
        sent.resolve();
        new Thread(fail);
        return new Promise(() => {});
      });
      Bun.sleepSync(100);
      first.resolve(); until(1);
      await Bun.sleep(20);
      blocking.resolve(); reach(2); until(3);
      Bun.sleepSync(950);
      fatal.resolve();
      console.log("exits");
      process.exit(1);`;
    const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadsKeptApart: "0", BUN_JSC_jsThreadSpareCarriers: "0" };
    expect(await runProgram({ "main.mjs": start + main }, env)).toMatchObject({ stdout: "exits", exitCode: 1 });
  });

  // Serial, because the exit only waits for 250 ms.
  test.serial("is reported to the end by the main thread when its starter exits", async () => {
    const main = `
      process.on("uncaughtException", () => (Bun.sleepSync(20), console.log("ok")));
      new Thread(() => {
        send();
        new Thread(() => (queueMicrotask(() => open(putOff)), fail()));
        wait(putOff);
        setTimeout(() => process.exit(0), 20);
      });`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  test("is printed at a fatal error", async () => {
    const main = `process.on("unhandledRejection", () => process.exit(0)); leak(() => { throw new Error("fa" + "tal"); })`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toMatchObject({
      stderr: expect.stringMatching(/error: fatal.*warn: .*Error: leaked/s),
      exitCode: 1,
    });
  });

  async function runTests(source: string, env = {}, flags: string[] = []) {
    using dir = tempDir("threads-same-thread", { "a.test.js": start + source });
    const { stderr, exitCode } = await run(
      [bunExe(), "test", "--useJSThreads", "--timeout=100000", ...flags, String(dir)],
      env,
    );
    return {
      failed: [...new Set(stderr.match(/(?<=\(fail\) )\w+/g))],
      isShown: /^error: (.*Error: )?leaked/m.test(stderr),
      exitCode,
    };
  }
  const onThread = (run: string) => `new Promise(done => setImmediate(() => new Thread(${run})))`;
  const late = "done(); Bun.sleepSync(20);";

  describe.each(["", `test("next", () => {});`])("fails its own test, before %j", next => {
    const failed = { failed: ["own"], isShown: true, exitCode: 1 };
    test.each([
      `async () => await ${onThread(`async () => { await Bun.sleep(1); ${late} fail(); }`)}`,
      `() => ${onThread(`() => { ${late} fail(); }`)}`,
      `() => ${onThread(`() => { ${late} Promise.try(fail); }`)}`,
      `end => void ${onThread(`() => { ${late} fail(); }`)}.then(end)`,
      `() => leak(() => open(stop))`,
      `end => void setImmediate(() => (leak(() => open(stop)), end(new Error())))`,
    ])("%s", async body => {
      expect(await runTests(`test("own", ${body}); ${next}`, noDeadline)).toEqual(failed);
    });

    test("if its starter is a Thread", async () => {
      const starter = `() => { new Thread(() => (done(), fail())); Bun.sleepSync(50); return Bun.sleep(200); }`;
      expect(await runTests(`test("own", () => ${onThread(starter)}); ${next}`, noDeadline)).toEqual(failed);
    });

    test("at the deadline, past its timeout and under fake timers", async () => {
      const source = `afterAll(() => open(stop)); test("own", () => { jest.useFakeTimers(); leak(); }, 900); ${next}`;
      expect(await runTests(source)).toEqual(failed);
    });
  });

  test.each([
    `leak(); test("innocent", () => {}, { retry: 1 });`,
    `describe("leaks", () => { leak(); test("innocent", () => {}); });`,
    `test("innocent", () => void setImmediate(leak));`,
    `await ${onThread(`() => { ${late} Promise.try(fail); }`)}; test("innocent", () => {});`,
    `await ${onThread(`() => { ${late} fail(); }`)}; test("innocent", () => {});`,
    `describe("leaks", async () => { await ${onThread(`() => { ${late} Promise.try(fail); }`)}; test("innocent", () => {}); });`,
    `new Thread(leak, () => (open(putOff), wait(stop))); wait(putOff); test("innocent", () => {});`,
  ])("fails the run but no test after %s", async source => {
    expect(await runTests(source)).toEqual({ failed: [], isShown: true, exitCode: 1 });
  });

  test.each([
    `box.promise.then(handle); new Thread(() => (hand(), setImmediate(setImmediate, () => open(putOff)))); while (!Atomics.load(words, putOff));`,
    `new Thread(() => [box.promise.then(it => (Bun.sleepSync(400), handle(it))), open(added)][0]); wait(added); hand();`,
  ])("can be handled before the first test: %s", async body => {
    const source = `
      const box = Promise.withResolvers(), hand = () => box.resolve([Promise.try(fail)]), handle = ([it]) => it.catch(() => {});
      describe("hands", () => { ${body} test("innocent", () => {}); });`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: [], isShown: false, exitCode: 0 });
  });

  test.each([
    `expect(Bun.sleep(3000)).resolves.toBeUndefined()`,
    `Bun.spawnSync([process.execPath, "-e", "Bun.sleepSync(3000)"])`,
  ])("and a test still times out in %s", async slow => {
    const source = `test("own", async () => { await ${onThread("done")}; ${slow}; }, 200);`;
    expect(await runTests(source)).toEqual({ failed: ["own"], isShown: false, exitCode: 1 });
  });

  test.each(["{}", "(open(stop), thread.asyncJoin())", "process.exit(0)"])(
    "fails the run if its thread has blocked, before a test that does %s",
    async next => {
      const source = `
      let thread;
      test("own", () => { thread = new Thread(leak, () => (open(putOff), wait(stop))); wait(putOff); });
      test("next", () => ${next}, { retry: 1 });`;
      expect(await runTests(source)).toEqual({ failed: [], isShown: true, exitCode: 1 });
    },
  );

  test("and only the last file waits for the Threads of a slow one", async () => {
    using dir = tempDir("threads-same-thread", {
      "a.test.js": `${start}
        const [a, b] = [1, 2].map(() => Promise.withResolvers());
        new Thread(() => [a.promise.then(() => Bun.sleepSync(700)), b.promise.then(() => (compute(), Bun.sleepSync(50), fail())), open(added)][1]);
        wait(added);
        a.resolve();
        test("slow", () => void Object.assign(globalThis, { wake: b.resolve, release: () => open(stop) }));`,
      "b.test.js": `test("later", () => wake());`,
      "c.test.js": `test("last", () => void release());`,
    });
    const files = ["a", "b", "c"].map(name => join(String(dir), name + ".test.js"));
    expect(await run([bunExe(), "test", "--useJSThreads", ...files], noDeadline)).toMatchObject(reported);
  });

  test("keeps the stores of rejections that were left to the Thread that made the promises", async () => {
    const main = `
      const storage = new (require("node:async_hooks").AsyncLocalStorage)(), sent = Promise.withResolvers();
      const state = { heard: 0 };
      let right = 0;
      process.on("unhandledRejection", it => { right += storage.getStore().id === +it.message; Atomics.add(state, "heard", 1); });
      sent.promise.then(() => {});
      new Thread(() => {
        const all = Array.from({ length: 5000 }, () => Promise.withResolvers());
        new Thread(() => all.forEach((it, id) => storage.run({ id }, it.reject, new Error(id)))).join();
        sent.resolve();
        setTimeout(() => {}, 1);
      });
      while (Atomics.load(state, "heard") < 5000) Bun.gc(true), Bun.sleepSync(1);
      console.log(right);`;
    expect(await runProgram({ "main.mjs": main }, shortDeadline)).toMatchObject({ stdout: "5000", exitCode: 0 });
  });

  const slowly = "Bun.sleepSync(30)";
  test.each([
    `receive(a, fail); await new Thread(a.resolve).asyncJoin();`,
    `new Thread(() => (new Thread(() => [a.promise.then(() => (open(putOff), fail())), open(added)][0]), Atomics.waitAsync(words, putOff, 0).value.then(() => ${slowly}))); wait(added); a.resolve();`,
    `receive(a, b.resolve); receive(c, fail); b.promise.then(c.resolve); a.resolve();`,
    `receive(a, b.resolve); b.promise.then(fail); setImmediate(a.resolve);`,
  ])("fails the run after the last test has left %s", async body => {
    const source = `
      const [a, b, c] = [1, 2, 3].map(() => Promise.withResolvers());
      function receive({ promise }, then) {
        Atomics.store(words, added, 0);
        new Thread(() => [promise.then(() => (${slowly}, then())), open(added)][0]);
        wait(added);
      }
      test("last", async () => { ${body} });`;
    expect(await runTests(source, noDeadline)).toMatchObject({ isShown: true, exitCode: 1 });
  });

  test("and a failed run stays so if a Thread exits during the wait after the last test", async () => {
    const source = `
      const { promise, resolve } = Promise.withResolvers();
      test("own", fail);
      afterAll(() => {
        new Thread(() => [promise.then(() => {}), open(added)][0]);
        new Thread(() => (wait(added), resolve(), open(putOff), Bun.sleepSync(500), process.exit(0)));
        wait(putOff);
      });`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: ["own"], isShown: true, exitCode: 1 });
  });

  test("runs a describe() that is called during the wait before the first test", async () => {
    const source = `
      const [a, b] = [1, 2].map(() => Promise.withResolvers());
      new Thread(() => [a.promise.then(() => (${slowly}, b.resolve(), ${slowly})), open(added)][0]);
      b.promise.then(() => describe("late", () => test("test", fail)));
      wait(added);
      a.resolve();
      test("innocent", () => {});`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: ["late"], isShown: true, exitCode: 1 });
  });

  test("is reported by a turn that has taken the reactions of two Threads", async () => {
    const main = `
      process.on("unhandledRejection", () => console.log("ok"));
      const both = [1, 2].map(() => Promise.withResolvers());
      Promise.all(both.map(it => it.promise)).then(fail);
      for (const it of both) new Thread(() => (it.resolve(), Atomics.add(words, added, 1)));
      while (Atomics.load(words, added) < 2);`;
    expect(await runProgram({ "main.mjs": start + main }, noDeadline)).toEqual(ok);
  });

  test.skipIf(isWindows)("keeps its time while the process is suspended", async () => {
    const main = `
      const box = Promise.withResolvers();
      new Thread(() => [box.promise.then(([it]) => (compute(), ${slowly}, it.catch(() => console.log("ok")))), open(added)][0]);
      wait(added);
      box.resolve([Promise.try(fail)]);
      setImmediate(setImmediate, () => {
        Bun.spawnSync(["sh", "-c", "kill -STOP $PPID; sleep 1.2; kill -CONT $PPID"]);
        open(stop);
      });`;
    const env = { BUN_JSC_jsThreadErrorDeadline: "100" };
    expect(await runProgram({ "main.mjs": start + main }, env)).toMatchObject({ stdout: "ok", exitCode: 0 });
  });

  test("can be joined by the first test", async () => {
    const source = `const thread = await ${onThread("() => (done(Thread.current), Bun.sleepSync(500), fail())")}; test("joins", () => expect(() => thread.join()).toThrow("lea" + "ked"));`;
    expect(await runTests(source, noDeadline)).toEqual({ failed: [], isShown: false, exitCode: 0 });
  });

  test("ends a Worker with code 1", async () => {
    const main = `
      if (isMainThread) new Worker(import.meta.filename).on("error", it => console.log(it.message)).on("exit", console.log);
      else ${onThread("done")}.then(fail);`;
    expect(await runProgram({ "main.mjs": start + main })).toEqual({ ...ok, stdout: "leaked\n1" });
  });

  test("and a test without one does not time out", async () => {
    const source = `
      const { promise, resolve } = Promise.withResolvers();
      new Thread(() => { promise.then(() => {}); open(added); compute(); });
      wait(added);
      afterAll(() => open(stop));
      test.concurrent("quick", () => resolve(), 500);
      test.concurrent("slow", () => new Promise(setImmediate).then(() => Bun.sleepSync(600)));`;
    expect(await runTests(source)).toEqual({ failed: [], isShown: false, exitCode: 0 });
  });
});

describe.concurrent.each(["--isolate", "--parallel=2"])("when %s ends the Threads of a file", flag => {
  async function runFirst(body: string) {
    using dir = tempDir("threads-same-thread", {
      "a.test.js": `test("first", async () => { ${body} });`,
      "b.test.js": `test("next", () => {});`,
    });
    return await run([
      bunExe(),
      "test",
      "--useJSThreads",
      flag,
      ...["a", "b"].map(it => join(String(dir), it + ".test.js")),
    ]);
  }

  test("a failure that a blocked starter has kept fails the run", async () => {
    const body = `
      const state = { hasFailed: 0 };
      new Thread(() => {
        new Thread(() => { setImmediate(() => Atomics.store(state, "hasFailed", 1)); throw new Error("lea" + "ked"); });
        Atomics.wait({ x: 0 }, "x", 0);
      });
      while (!Atomics.load(state, "hasFailed")) await Bun.sleep(1);`;
    expect(await runFirst(body)).toMatchObject({
      stderr: expect.stringMatching(/error: leaked[^]* 1 error/),
      exitCode: 1,
    });
  });
});

describe.concurrent.each(["process", "Worker"])("a %s that runs out of work reports", group => {
  test.each([
    // Nothing tells the Thread that the root has tried to end, hence the timeout.
    `new Promise(done => setImmediate(() => new Thread(() => (Promise.try(fail), done(), Atomics.wait({ x: 0 }, "x", 0, 200)))))`,
    `fromThread(() => Promise.withResolvers()).then(job => last(() => job.reject(new Error("lea" + "ked"))))`,
    `fromThread(() => Promise.withResolvers()).then(job => process.once("beforeExit", () => job.reject(new Error("lea" + "ked"))))`,
    `process.on("unhandledRejection", () => process.nextTick(fail)); fromThread(() => 0).then(() => last(() => Promise.reject()))`,
    `process.on("beforeExit", () => process.exit()); fromThread(() => 0).then(() => last(() => Promise.try(fail)))`,
  ])("%s", async body => {
    const main = `
      import { isMainThread, Worker } from "node:worker_threads";
      const fail = () => { throw new Error("lea" + "ked"); };
      const fromThread = run => new Promise(resolve => setImmediate(() => new Thread(() => resolve(run()))));
      // The ended Thread keeps the event loop alive for a moment, which a program cannot see.
      const last = run => void setTimeout(run, 50);
      if (${group === "Worker"} && isMainThread) new Worker(import.meta.filename);
      else { ${body}; }`;
    expect(await runProgram({ "main.mjs": main })).toMatchObject({
      stderr: expect.stringContaining("error: leaked"),
      exitCode: 1,
    });
  });
});

test.concurrent("--isolate calls no listener of a Thread that awaits", async () => {
  // A server of the file's own would hang up when the file ends.
  using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const source = `test("leaves", async () => {
    await new Promise(connected => new Thread(async () => {
      (await Bun.connect({ hostname: "127.0.0.1", port: ${server.port}, socket: { data() {}, close: () => console.log("closed") } })).unref();
      await new Promise(connected);
    }));
    await Bun.sleep(10);
  });`;
  using dir = tempDir("threads-same-thread", { "a.test.js": source, "b.test.js": source });
  const { stdout, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--isolate", String(dir)]);
  expect(stdout).not.toContain("closed");
  expect(exitCode).toBe(0);
});

test.concurrent("--isolate does not let a join() return for a Thread that still awaits", async () => {
  const source = `test("leaves", () => {
    const joiner = new Thread(() => (new Thread(() => new Promise(() => {})).join(), console.log("returned")));
    expect(() => joiner.join()).toThrow("Deadlock");
  });`;
  using dir = tempDir(
    "threads-same-thread",
    Object.fromEntries([..."abcdef"].map(name => [`${name}.test.js`, source])),
  );
  const { stdout, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--isolate", String(dir)]);
  expect(stdout).not.toContain("returned");
  expect(exitCode).toBe(0);
});

test.concurrent("a test goes on as itself after awaiting what a thread settles", async () => {
  using dir = tempDir("threads-same-thread", {
    "a.test.js": `
      test("named", async () => {
        new Thread(() => new Promise(() => {}));
        await new Promise(resolve => setImmediate(() => new Thread(resolve)));
        expect.assertions(1);
        expect(expect.getState().currentTestName).toBe("named");
      });`,
  });
  expect(await run([bunExe(), "test", "--useJSThreads", join(String(dir), "a.test.js")])).toMatchObject({
    stderr: expect.stringContaining("1 pass"),
    exitCode: 0,
  });
});
