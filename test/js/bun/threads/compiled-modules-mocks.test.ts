import { afterAll, expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { commandsIn, helpers } from "./compiled-modules";
import { endOfCompiledTestRun } from "./compiled-test-run";

const dir = tempDir("threads-compiled-modules-mocks", {});
const { run } = commandsIn(() => dir);

afterAll(() => dir[Symbol.dispose]());

const awaiting = Array.from({ length: 12 }, (_, index) => `./awaits${index}.mjs`);
const defersBetween = `import defer * as it from "./between.mjs"; export { it };`;
const restOfRoot = `import "./slow.mjs"; export var value = Number("1");`;

test.concurrent.each<[name: string, files: Record<string, string>]>([
  ["an import", {}],
  [
    "the use of a deferred namespace",
    { "late.mjs": `import defer * as it from "./importer.mjs"; export var copy = it.copy;` },
  ],
  [
    "an import of a cycle whose member has had its turn",
    { "root.mjs": `import "./member.mjs"; ${restOfRoot}`, "member.mjs": `import "./root.mjs"; ${defersBetween}` },
  ],
])(
  "what another thread's import defer has evaluated is protected until its cycle ends, for %s",
  async (_, files) => {
    const awaits = `import { x } from "./mocked.mjs"; globalThis.x = x; await inAwaits();`;
    using tests = tempDir("threads-deferred-mock", {
      "helpers.cjs": helpers,
      "main.test.mjs": `
        import { heapStats } from "bun:jsc";
        import { expect, test, vi } from "bun:test";
        import { letOthersBlock, signal, until } from "./helpers.cjs";
        test("load", async () => {
          let started = 0;
          const [gate, allAwait] = [Promise.withResolvers(), Promise.withResolvers()];
          globalThis.inAwaits = () => (++started === ${awaiting.length} && allAwait.resolve(), gate.promise);
          globalThis.inSlow = () => (signal("slow"), until("asks"), letOthersBlock());
          const importAll = () => Promise.all([${awaiting.map(path => `import("${path}")`)}]).then(() => {});
          const nextTask = () => new Promise(setImmediate);

          vi.doMock("./mocked.mjs", () => ({ x: -1 }));
          const first = importAll();
          await allAwait.promise;
          await nextTask();
          const thread = new Thread(async () => (await import("./root.mjs")).value);
          await new Thread(() => until("slow")).asyncJoin();
          gate.resolve();
          await first;
          for (let x = 0; x < 3; x++) {
            vi.doMock("./mocked.mjs", () => ({ x }));
            await importAll();
            await nextTask();
            Bun.gc(true);
          }
          const protectedInLoad = heapStats().protectedObjectTypeCounts.CompiledModuleRecord;
          signal("asks");
          expect([(await import("./late.mjs")).copy, await thread.asyncJoin()]).toEqual([1, 1]);
          expect(protectedInLoad).toBeGreaterThanOrEqual(${awaiting.length});
          expect(heapStats().protectedObjectTypeCounts).not.toHaveProperty("CompiledModuleRecord");
        }, 60_000);`,
      ...Object.fromEntries(awaiting.map(path => [path, awaits])),
      "mocked.mjs": `export var x = Number("1");`,
      "between.mjs": awaiting.map(path => `import "${path}";`).join(""),
      "root.mjs": defersBetween + restOfRoot,
      "slow.mjs": `inSlow(); export {};`,
      "importer.mjs": `import { value } from "./root.mjs"; export var copy = value;`,
      "late.mjs": `import * as it from "./importer.mjs"; export var copy = it.copy;`,
      ...files,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

const aboveMock = (imports: string, awaits: string, read: string) =>
  `${imports} spin(); ${awaits} export var value = spin(); export const get = () => ${read};`;
const importsA = `import * as a from "./a.mjs";`;
const importsB = `import * as b from "./b.mjs";`;
const importsMocked = `import { x } from "./mocked.mjs"; globalThis.x = x;`;

test.concurrent.each([
  ["a top-level await", aboveMock(importsB, "", "b.value"), aboveMock(importsMocked, "await 0;", "1")],
  ["a cycle", aboveMock(importsB, "", "b.value"), aboveMock(importsA + importsMocked, "", "a.value")],
  [
    "a cycle of top-level awaits",
    aboveMock(importsB, "await 0;", "b.value"),
    aboveMock(importsA + importsMocked, "await 0;", "a.value"),
  ],
])(
  "threads import %s above a module that the main thread mocks again and again",
  async (_, a, b) => {
    using tests = tempDir("threads-compiled-mock-race", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        const counts = new Int32Array(2);
        globalThis.spin = () => {
          Atomics.add(counts, 1, 1);
          for (const end = performance.now() + 0.1; performance.now() < end; );
          return 1;
        };
        test("race", async () => {
          const seen = new Set();
          const load = async turn => {
            for (let steps = turn % 9; steps--; ) await 0;
            const it = await (turn & 1 ? import("./a.mjs") : import("./b.mjs"));
            seen.add(it.value).add(it.get());
          };
          const work = async turn => {
            do await load(turn++);
            while (!Atomics.load(counts, 0));
          };
          vi.doMock("./mocked.mjs", () => ({ x: -1 }));
          await load(1);
          const threads = [1, 2, 3].map(turn => new Thread(() => work(turn)));
          try {
            for (let x = 0; x < 300; x++) {
              vi.doMock("./mocked.mjs", () => ({ x }));
              await load(x);
            }
          } finally {
            Atomics.store(counts, 0, 1);
          }
          await Promise.all(threads.map(thread => thread.asyncJoin()));
          expect({ seen: [...seen], spins: counts[1] }).toEqual({ seen: [1], spins: 4 });
        }, 60_000);`,
      "a.mjs": a,
      "b.mjs": b,
      "mocked.mjs": `export var x = Number("1");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

const needsFlag = `TypeError: Cannot start a thread, because this test run can mock modules. Run "bun test --aot --useJSThreads --isolate"`;
const startsThread = `export function start() { try { return new Thread(() => "started").join(); } catch (error) { return String(error); } }`;
const startsInWorker = {
  "start.mjs": `export const start = () => new Promise((onmessage, onerror) => Object.assign(new Worker(new URL("./worker.mjs", import.meta.url)), { onmessage, onerror })).then(it => it.data);`,
  "worker.mjs": `${startsThread} postMessage(start());`,
};
const modelsOfForum = {
  "models.mjs": `export class Thread { title = "a model"; }`,
  "start.mjs": `import * as models from "./models.mjs"; Object.assign(globalThis, models); export const start = () => new Thread().title;`,
};

test.concurrent.each<[name: string, flags: string[], files: Record<string, string>, started: string, copy: number]>([
  ["refuses to start a thread", [], {}, needsFlag, 3],
  ["refuses to start a thread under --isolate", ["--isolate"], {}, needsFlag, 3],
  ["refuses to start a thread in a Worker", [], startsInWorker, needsFlag, 3],
  ["starts threads and runs importers once with --useJSThreads", ["--useJSThreads"], {}, "started", 2],
  ["runs importers again if Thread is a global model of the program", [], modelsOfForum, "a model", 3],
])(
  "a compiled test run with module mocks %s",
  async (_, flags, files, started, copy) => {
    using tests = tempDir("threads-compiled-mock-importer", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { start } from "./start.mjs";
        test("mock", async () => {
          const seen = [await start()];
          for (const x of [2, 3]) {
            vi.doMock("./mocked.mjs", () => ({ x }));
            const it = await import("./importer.mjs");
            seen.push([it.copy, it.get()]);
          }
          expect(seen).toEqual([${JSON.stringify(started)}, [2, 2], [${copy}, 3]]);
        }, 60_000);`,
      "importer.mjs": `import { x } from "./mocked.mjs"; export const copy = x, get = () => x;`,
      "mocked.mjs": `export var x = Number("1");`,
      "start.mjs": startsThread,
      ...files,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", ...flags)).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.concurrent.each<[flags: string[], files: number, started: string]>([
  [["./a.test.mjs"], 1, "started"],
  [["--isolate"], 2, "started"],
  [[], 2, needsFlag],
])(
  "a compiled test run whose mocks only import statements reach, with %j",
  async (flags, files, started) => {
    const file = (x: number) => `
      import { expect, mock, test } from "bun:test";
      import { get } from "./importer.mjs";
      import { start } from "./start.mjs";
      mock.module("./mocked.mjs", () => ({ x: ${x} }));
      test("mock", () => expect([start(), get()]).toEqual([${JSON.stringify(started)}, ${x}]), 60_000);`;
    using tests = tempDir("threads-compiled-static-mock", {
      "a.test.mjs": file(2),
      "b.test.mjs": file(3),
      "importer.mjs": `import { x } from "./mocked.mjs"; export const get = () => x;`,
      "mocked.mjs": `export var x = Number("1");`,
      "start.mjs": startsThread,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", ...flags)).toMatchObject(endOfCompiledTestRun(files));
  },
  120_000,
);

test.concurrent(
  "a compiled test run that spies and resets modules starts threads without a flag",
  async () => {
    const file = `
      import { expect, test, vi } from "bun:test";
      import * as it from "./start.mjs";
      test("start", async () => {
        vi.spyOn(it, "start");
        vi.resetModules();
        expect([it.start(), (await import("./start.mjs")).start()]).toEqual(["started", "started"]);
      }, 60_000);`;
    using tests = tempDir("threads-compiled-no-mocks", {
      "a.test.mjs": file,
      "b.test.mjs": file,
      "start.mjs": startsThread,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(2));
  },
  120_000,
);

const mocksWithTwo = `vi.doMock("./mocked.mjs", () => ({ x: 2 }));`;
test.concurrent.each([
  ["awaits it in the factory of a mock", `vi.doMock("./mocked.mjs", async () => (await pause(), { x: 2 }));`],
  ["awaits it at the top level", `vi.doUnmock("./mocked.mjs");`],
  ["joins it", `${mocksWithTwo} globalThis.inBody = () => (signal("loading"), thread.join());`],
  ["polls for it", `${mocksWithTwo} globalThis.inBody = () => (signal("loading"), poll());`],
])(
  "a thread's require() returns its own module if a load after resetModules() %s",
  async (_, change) => {
    using tests = tempDir("threads-compiled-reset-in-require", {
      "helpers.cjs": helpers,
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        test("reset", async () => {
          globalThis.inBody = () => {};
          vi.doMock("./mocked.mjs", () => ({ x: 1 }));
          await import("./importer.mjs");
          vi.resetModules();
          globalThis.inBody = () => (signal("body"), until("loading"));
          const done = new Int32Array(1);
          const thread = new Thread(() => {
            try { return require("./importer.mjs").copy; } catch (error) { return error.message; } finally { Atomics.store(done, 0, 1); }
          });
          until("body");

          globalThis.pause = () => (signal("loading"), thread.asyncJoin());
          const poll = () => {
            for (const deadline = Date.now() + 20_000; !Atomics.load(done, 0); Bun.sleepSync(1)) {
              if (Date.now() > deadline) throw new Error("require() has not returned");
            }
          };
          vi.resetModules();
          ${change}
          expect([(await import("./importer.mjs")).copy, await thread.asyncJoin()]).toEqual([2, 1]);
        }, 60_000);`,
      "importer.mjs": `import { x } from "./mocked.mjs"; const before = x; inBody(); export var copy = before;`,
      "mocked.mjs": `await pause(); export var x = Number("2");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent(
  "the main thread's require() returns its own module if a thread is loading the file again",
  async () => {
    using tests = tempDir("threads-compiled-reset-in-main-require", {
      "helpers.cjs": helpers,
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        test("reset", async () => {
          globalThis.inBody = () => {};
          vi.doMock("./mocked.mjs", () => ({ x: 1 }));
          await import("./importer.mjs");
          vi.resetModules();
          const thread = new Thread(async () => (until("reset"), (await import("./importer.mjs")).copy));
          globalThis.inBody = () => {
            globalThis.inBody = () => {};
            vi.resetModules();
            vi.doMock("./mocked.mjs", () => (signal("loading"), until("required"), { x: 2 }));
            signal("reset");
            until("loading");
          };
          let required;
          try { required = require("./importer.mjs").copy; } finally { signal("required"); }
          expect([required, await thread.asyncJoin()]).toEqual([1, 2]);
        }, 60_000);`,
      "importer.mjs": `import { x } from "./mocked.mjs"; export var copy = x; inBody();`,
      "mocked.mjs": `export var x = Number("0");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent(
  "each run of a test file that only names Thread keeps its own imports",
  async () => {
    using tests = tempDir("threads-compiled-rerun", {
      "main.test.mjs": `
        import { expect, test } from "bun:test";
        import { count } from "./counter.mjs";
        globalThis.Base = globalThis.Thread || Object;
        test("run", () => {
          const readers = (globalThis.readers ??= []);
          readers.push(() => count);
          delete require.cache[require.resolve("./counter.mjs")];
          expect(readers.map(read => read())).toEqual([1, 2].slice(0, readers.length));
        });`,
      "counter.mjs": `export const count = (globalThis.loads = (globalThis.loads ?? 0) + 1);`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--rerun-each=2")).toMatchObject(
      endOfCompiledTestRun(2),
    );
  },
  120_000,
);

test.concurrent(
  "after resetModules(), a thread can require() the asynchronous cycle that has started it",
  async () => {
    using tests = tempDir("threads-compiled-reset-async-cycle", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        test("cycle", async () => {
          vi.doMock("./mocked.mjs", () => ({ x: 1 }));
          globalThis.inBody = () => {};
          await import("./root.mjs");
          vi.resetModules();
          const read = () => [require("./member.mjs").early, require("./root.mjs").hoisted()];
          globalThis.inBody = async () => [new Thread(read).join(), await new Thread(read).asyncJoin()];
          expect((await import("./root.mjs")).seen).toEqual([[1, 2], [1, 2]]);
        }, 60_000);`,
      "root.mjs": `export { seen } from "./member.mjs"; export function hoisted() { return 2; }`,
      "member.mjs": `import "./root.mjs"; import { x } from "./mocked.mjs"; export var early = x; await 0; export var seen = await inBody();`,
      "mocked.mjs": `export var x = Number("0");`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent(
  "a thread can require() a compiled module that was deferred before resetModules() evicted its import",
  async () => {
    using tests = tempDir("threads-compiled-reset-deferred", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        test("require", async () => {
          let defers;
          globalThis.runs = 0;
          // resets.mjs is not evicted until its body ends, so the second defers.mjs links the compiled deferred.mjs.
          globalThis.inBody = () => {
            globalThis.inBody = () => {};
            vi.resetModules();
            defers = require("./defers.mjs");
          };
          await import("./resets.mjs");
          expect(runs).toBe(0);
          const read = () => require("./deferred.mjs");
          const [namespace, two] = await new Thread(() => [read(), read().two]).asyncJoin();
          expect([two, defers.it.two, runs]).toEqual([2, 2, 1]);
          expect(read()).toBe(namespace);
        }, 60_000);`,
      "resets.mjs": `import "./defers.mjs"; inBody(); export var one = Number("1");`,
      "defers.mjs": `import defer * as it from "./deferred.mjs"; export { it };`,
      "deferred.mjs": `import { one } from "./resets.mjs"; globalThis.runs++; export var two = one + 1;`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.concurrent.each([
  ["import", `import { value } from "mocked"; export const copy = value;`, `export { copy } from "library";`],
  [
    "export *",
    `export * from "mocked";`,
    `import * as all from "library"; export const copy = all.value; export { all };`,
  ],
])(
  "the original of a mocked package can require a cycle after a thread has started: %s",
  async (_, library, importer) => {
    using tests = tempDir("threads-beside-mock", {
      "main.test.mjs": `
        import { expect, test, vi } from "bun:test";
        import { writeFileSync } from "node:fs";
        vi.mock("mocked", () => ({ value: "mock" }));
        globalThis.keep = () => import("library");
        test("require", async () => {
          const [fromDisk] = ["/generated.mjs"].map(name => import.meta.dir + name);
          writeFileSync(fromDisk, ${JSON.stringify(importer)});
          await import("mocked");
          new Thread(() => {}).join();
          let count, runs = 0;
          globalThis.inOriginal = () => (runs++, (count = require("./cycle.cjs").count));
          expect([require(fromDisk).copy, count, runs]).toEqual(["original", 2, 1]);
        }, 60_000);`,
      "cycle.cjs": `exports[globalThis.key ?? "one"] = 1; exports.count = require("./cycle.mjs").count;`,
      "cycle.mjs": `import * as file from "./cycle.cjs"; export const count = Object.keys(file).length;`,
      "node_modules/mocked/package.json": `{ "main": "index.cjs" }`,
      "node_modules/mocked/index.cjs": `globalThis.inOriginal?.(); exports[globalThis.key ?? "value"] = "original";`,
      "node_modules/library/package.json": `{ "main": "index.mjs", "type": "module" }`,
      "node_modules/library/index.mjs": library,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);
