import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { statSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "same-thread-fixture.js");
const ok = { stdout: "ok", stderr: "", exitCode: 0 };

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, PLAIN_BUN: bunExe(), ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

// These must not depend on the limit.
const envOf = (name: string) => (/is not unhandled/.test(name) ? { BUN_JSC_jsThreadWaitForHandlers: "1000000" } : {});
const names = (await run([bunExe(), "--useJSThreads", fixture])).stdout.split("\n");

describe.each([
  ["from source", {}],
  ["on one carrier", { BUN_JSC_jsThreadCarriers: "1" }],
])("%s", (_, env) => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name], { ...env, ...envOf(name) })).toEqual(ok);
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
    expect(await run([executable, name], envOf(name))).toEqual(ok);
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

async function runProgram(files: Record<string, string>) {
  using dir = tempDir("threads-same-thread", files);
  return await run([bunExe(), "--useJSThreads", join(String(dir), Object.keys(files)[0])]);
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

  test.concurrent("leave their native threads to the next file under --isolate", async () => {
    const source = `test("awaits", () => {
      for (const past of [Object, Bun.sleep]) expect(() => new Thread(async () => (await past(1), await new Promise(() => {}))).join()).toThrow("Deadlock");
      console.log("tasks", require("node:fs").readdirSync("/proc/self/task").length);
    });`;
    using dir = tempDir(
      "threads-same-thread",
      Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${i}.test.js`, source])),
    );
    const env = { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_numberOfGCMarkers: "1", UV_THREADPOOL_SIZE: "2" };
    const { stdout, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--isolate", String(dir)], env);
    const counts = stdout.match(/(?<=tasks )\d+/g)!.map(Number);
    expect(counts[39] - counts[9]).toBeLessThan(15);
    expect(exitCode).toBe(0);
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

describe("a rejection that a Thread is holding back is not lost", () => {
  // Nothing shows that the Thread has begun to wait, but it has nothing else to do by then.
  const leak = `
    const [{ promise, resolve }, state] = [Promise.withResolvers(), { isLeaked: 0 }];
    setImmediate(() => new Thread(() => (resolve(), Promise.reject(new Error("leaked")), Atomics.store(state, "isLeaked", 1))));
    await promise;
    while (!Atomics.load(state, "isLeaked"));
    Bun.sleepSync(200);`;
  test.concurrent.each([
    ["at an exit", [], `${leak} process.exit();`],
    ["at the end of a test", ["test"], `test("leaks", async () => { ${leak} });`],
  ])("%s", async (_, command, source) => {
    using dir = tempDir("threads-same-thread", { "a.test.js": source });
    const cmd = [bunExe(), ...command, "--useJSThreads", join(String(dir), "a.test.js")];
    expect(await run(cmd, { BUN_JSC_jsThreadWaitForHandlers: "400" })).toMatchObject({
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
