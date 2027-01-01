import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "examples-fixture.ts");

const examples = Object.entries({
  "call": [3, true, true, 0, true],
  "exception": true,
  "one realm": [true, true, true],
  "parallel map": [5008, 5000],
  "shared cache": [200, 200, 200],
  "cancellation": ["stopped", "stopped"],
  "live progress": ["1/3", "2/3", "3/3"],
  "blocking handoff": "processed mail",
  "async handoff": ["hello", 0],
  "thread local": [[true, 43], 42],
  "restrict": [true, "hello"],
  "event loop": ["tick", "microtask", "timeout"],
  "reactions run on the registering thread": [true, "registered"],
  "fetch from a thread": ["echo 0", "echo 1", "echo 2"],
});

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(examples)("%s", async (name, expected) => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual({
      stdout: JSON.stringify(expected),
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-examples", {});
    executable = join(String(dir), isWindows ? "examples.exe" : "examples");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(examples)("%s", async (name, expected) => {
    expect(await run(executable, name)).toEqual({ stdout: JSON.stringify(expected), stderr: "", exitCode: 0 });
  });
});

test("the thread pool of the documentation", async () => {
  const docs = await Bun.file(join(import.meta.dir, "../../../../docs/runtime/threads.mdx")).text();
  using dir = tempDir("threads-examples", {
    "pool.ts": `${/```ts pool\.ts .*([^]*?)```/.exec(docs)![1]}
      const shared = new Pool(2);
      async function sum() {
        const { id } = Thread.current;
        let total = 0;
        for (let i = 0; i < 100; i++) total += await shared.run(() => i);
        return Thread.current.id === id && total;
      }
      console.log(await Promise.all([sum(), new Thread(sum).asyncJoin()]));
      const queued = shared.run(() => { throw new RangeError("of a job"); }).catch(String);
      shared.close();
      console.log(await queued);
      console.log(await shared.run(() => 1).catch(String));
      export {};`,
  });
  const source = join(String(dir), "pool.ts");
  const executable = join(String(dir), isWindows ? "pool.exe" : "pool");
  const stdout = "[ 1, 4, 9 ]\n[ 4950, 4950 ]\nRangeError: of a job\nError: The pool is closed";
  expect(await run(bunExe(), "--useJSThreads", source)).toEqual({ stdout, stderr: "", exitCode: 0 });
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual({ stdout, stderr: "", exitCode: 0 });
}, 120_000);

test("count() of the documentation", async () => {
  const docs = await Bun.file(join(import.meta.dir, "../../../../docs/runtime/threads.mdx")).text();
  using dir = tempDir("threads-examples", {
    "count.ts": `${/```ts count\.ts .*([^]*?)```/.exec(docs)![1]}
      const started = { n: 0 };
      function work() {
        Atomics.add(started, "n", 1);
        while (Atomics.load(started, "n") < 4);
        for (let i = 0; i < 20000; i++) count("word" + (i >> 1));
      }
      for (const thread of Array.from({ length: 4 }, () => new Thread(work))) thread.join();
      console.log(counts.size, ...new Set(counts.values().map(entry => entry.n)));`,
  });
  const source = join(String(dir), "count.ts");
  const executable = join(String(dir), isWindows ? "count.exe" : "count");
  const expected = { stdout: "10000 8", stderr: "", exitCode: 0 };
  expect(await run(bunExe(), "--useJSThreads", source)).toEqual(expected);
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual(expected);
}, 120_000);

test("mapOnThreads() of the documentation", async () => {
  const docs = await Bun.file(join(import.meta.dir, "../../../../docs/runtime/threads.mdx")).text();
  const texts = ["1", "1 2 3 4 5 6"];
  using dir = tempDir("threads-examples", {
    "a.txt": texts[0],
    "b.txt": texts[1],
    "map.ts": `process.chdir(process.argv[2]!);
      ${/```ts map-on-threads\.ts .*([^]*?)```/.exec(docs)![1]}
      const cores = navigator.hardwareConcurrency;
      const items = Array.from({ length: 4 * cores }, (_, i) => i);
      const counter = () => ({ n: 0 });
      function add(it: { n: number }) {
        Atomics.add(it, "n", 1);
        Atomics.notify(it, "n");
      }
      function waitFor(it: { n: number }, goal: number) {
        for (let n; (n = Atomics.load(it, "n")) < goal; ) Atomics.wait(it, "n", n);
      }
      console.log(String(await mapOnThreads(items, i => i)) === String(items), await mapOnThreads([], String));

      const [waiting, shared] = [counter(), Promise.withResolvers<void>()];
      const ids = mapOnThreads(items, () => {
        const id = shared.promise.then(() => Thread.current.id);
        add(waiting);
        return id;
      });
      waitFor(waiting, cores);
      shared.resolve();
      console.log((await ids).slice(cores).includes(0));

      const [started, reported, ended] = [counter(), counter(), counter()];
      console.log(await mapOnThreads(items, i => {
        add(started);
        waitFor(started, cores);
        if (!i) throw new RangeError("of a job");
        waitFor(reported, 1);
        add(ended);
      }).catch(String));
      add(reported);
      process.on("exit", () => console.log(started.n - cores, ended.n - cores));
      export {};`,
  });
  const source = join(String(dir), "map.ts");
  const executable = join(String(dir), isWindows ? "map.exe" : "map");
  const sizes = texts.map(text => Bun.gzipSync(text).length).join(", ");
  const expected = { stdout: `[ ${sizes} ]\ntrue []\nfalse\nRangeError: of a job\n0 -1`, stderr: "", exitCode: 0 };
  expect(await run(bunExe(), "--useJSThreads", source, String(dir))).toEqual(expected);
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  expect(await run(executable, String(dir))).toEqual(expected);
}, 120_000);

test("adopt() of the documentation", async () => {
  const docs = await Bun.file(join(import.meta.dir, "../../../../docs/runtime/threads.mdx")).text();
  using dir = tempDir("threads-examples", {
    "adopt.ts": /```ts adopt\.ts .*([^]*?)```/.exec(docs)![1],
    "library.ts": `export const hooks = { release(pointer: number) {} };
      export const release = (pointer: number) => hooks.release(pointer);`,
    "main.ts": `import { ptr } from "bun:ffi";
      import { hooks } from "./library";
      const memory = Uint8Array.from({ length: 400 }, (_, i) => i).buffer;
      const views: Uint8Array[] = [];
      const dropped = new Set<number>();
      const mistakes = new Set<string>();
      const releasedBy = new Set<string>();
      async function dropSome() {
        for (let i = 0; i < 100; i++) dropped.add(ptr(memory, --views.length));
        for (let i = 0; i < 100 && dropped.size > 20; i++) {
          await new Thread(() => Bun.gc(true)).asyncJoin();
          await new Promise(resolve => setImmediate(resolve));
        }
        if (dropped.size > 20) mistakes.add("not released");
      }
      await new Thread(async () => {
        const creator = Thread.current;
        const { adopt, lock } = await import("./adopt");
        hooks.release = pointer => {
          if (!dropped.delete(pointer)) mistakes.add("in use or released twice");
          try {
            lock.hold(() => mistakes.add("without the lock"));
          } catch (error) {
            if (!String(error).includes("not recursive")) throw error;
          }
          releasedBy.add(Thread.current === creator ? "creator" : Thread.current.id ? "other" : "main");
        };
        for (let i = 0; i < 400; i++) views.push(new Uint8Array(adopt(ptr(memory, i), 1)));
        await dropSome();
      }).asyncJoin();
      await dropSome();
      await dropSome();
      const kept = views.filter((view, i) => String(view) === String(i)).length;
      console.log(JSON.stringify({ releasedBy: [...releasedBy], mistakes: [...mistakes], kept }));`,
  });
  const source = join(String(dir), "main.ts");
  const executable = join(String(dir), isWindows ? "adopt.exe" : "adopt");
  const stdout = JSON.stringify({ releasedBy: ["creator", "main"], mistakes: [], kept: 100 });
  const expected = { stdout, stderr: "", exitCode: 0 };
  expect(await run(bunExe(), "--useJSThreads", source)).toEqual(expected);
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual(expected);
}, 120_000);
