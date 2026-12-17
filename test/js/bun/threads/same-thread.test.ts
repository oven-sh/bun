import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { statSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "same-thread-fixture.js");
const ok = { stdout: "ok", stderr: "", exitCode: 0 };

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, PLAIN_BUN: bunExe(), ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

const names = (await run([bunExe(), "--useJSThreads", fixture])).stdout.split("\n");

describe.each([
  ["from source", {}],
  ["on one carrier", { BUN_JSC_jsThreadCarriers: "1" }],
])("%s", (_, env) => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name], env)).toEqual(ok);
  });
});

describe("compiled", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-same-thread", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run([executable, name])).toEqual(ok);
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

// The steps of so long a queue are not due when the waiting threads first look for a deadlock.
test.concurrent.each([0, 4])("a require() that needs its own steps is no deadlock, beside %d others", async others => {
  const files = {
    "main.cjs": `
      setImmediate(() => {
        for (let i = 0; i < 100000; i++) queueMicrotask(Object);
        globalThis.box = { isLoading: 0, promise: Promise.all([1, 2]) };
        new Thread(() => require("./lib.cjs"));
        while (!Atomics.load(box, "isLoading"));
        const load = () => require("./lib.cjs").text;
        const threads = Array.from({ length: ${others} }, () => new Thread(load));
        // So that their timers are due first.
        if (threads.length) Bun.sleepSync(50);
        console.log(...new Set([load(), ...threads.map(thread => thread.join())]));
      });`,
    "lib.cjs": `
      Atomics.store(box, "isLoading", 1);
      new Thread(async () => await box.promise).join();
      exports.text = "ok";`,
  };
  expect(await runProgram(files)).toEqual(ok);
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
