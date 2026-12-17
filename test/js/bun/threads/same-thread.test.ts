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
