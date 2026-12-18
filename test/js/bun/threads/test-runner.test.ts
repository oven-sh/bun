import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { endOfCompiledTestRun } from "./compiled-test-run";

test.concurrent("the test runner waits for promises that other threads settle", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--useJSThreads", join(import.meta.dir, "test-runner-fixture.js")],
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 19 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

async function expectOnlyItsTestToFail(callback: string) {
  using dir = tempDir("threads-test-runner", {
    "one.test.js": `
      import { expect, test } from "bun:test";
      const fail = () => expect(1).toBe(2), turn = () => new Promise(setImmediate);
      test("first", ${callback});
      test("innocent", turn);
      test("last", ${callback});`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--useJSThreads"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ failures: stderr.match(/^\(fail\) \w+|Unhandled error/gm), exitCode }).toEqual({
    failures: ["(fail) first", "(fail) last"],
    exitCode: 1,
  });
}

test.concurrent("a test fails if it drops the rejected promise that join() returns", () =>
  expectOnlyItsTestToFail(`() => void new Thread(async () => fail(await turn())).join()`),
);

describe.concurrent("a thread that has failed and is not joined when its file ends", () => {
  // Only with this import does an "uncaughtException" listener get the error.
  const head = (body: string) => `
    import { test } from "${body.includes("uncaughtException") ? "vitest" : "bun:test"}";
    const state = (globalThis.state ??= { failed: 0, ready: 0, open: 0 });
    const signal = name => (Atomics.add(state, name, 1), Atomics.notify(state, name));
    const until = (name, count = 1) => {
      for (let seen; (seen = Atomics.load(state, name)) < count; ) Atomics.wait(state, name, seen);
    };
    // A thread that has failed still runs its callbacks.
    const fail = () => { setImmediate(signal, "failed"); throw new Error("lost"); };
    const start = (fn, count = 1, afterwards = () => {}) => {
      state.starter = new Thread(() => {
        const children = Array.from({ length: count }, () => new Thread(fn));
        until("open");
        return afterwards(children);
      });
      until("failed", count);
    };
    const release = () => (signal("open"), state.starter.asyncJoin());
    const catches = ([child]) => { try { child.join(); } catch (error) { console.error("caught", error.message); } };`;

  async function run(bodies: string[], flags: string[] = [], env = bunEnv) {
    const files = Object.fromEntries(
      bodies.map((body, index) => [`./${index}.test.js`, `${head(body)}\ntest("", () => { ${body} });`]),
    );
    using dir = tempDir("threads-test-runner", files);
    const cmd = [bunExe(), "test", "--useJSThreads", ...flags, ...Object.keys(files)];
    await using proc = Bun.spawn({ cmd, env, cwd: String(dir), stdout: "ignore", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    return { events: stderr.match(/^(error: lost|RangeError: .*|caught \w+|next file| \d+ errors?)$/gm), exitCode };
  }
  // The event loop does not turn again after this.
  const last = (code: string) => `setImmediate(() => { ${code} until("failed"); });`;
  const nextFile = `console.error("next file");`;

  test.each([
    ["its starter is blocked", `start(fail);`],
    ["it rejects and its starter is blocked", `start(async () => fail(await 0));`],
    ["its starter has ended", last(`new Thread(() => void new Thread(fail)).join();`)],
    ["the test has started it", last(`new Thread(fail);`)],
    ["the error is in its callback", last(`new Thread(() => void setImmediate(fail));`)],
  ])("fails the run if %s", async (_, body) => {
    expect(await run([body])).toEqual({ events: ["error: lost", " 1 error"], exitCode: 1 });
  });

  test("fails the run if it could not be started", async () => {
    const limits = {
      BUN_JSC_jsThreadCarriers: "1",
      BUN_JSC_jsThreadSpareCarriers: "0",
      BUN_JSC_jsThreadStacksBeforeFailure: "6",
    };
    const body = `
      new Thread(() => {
        state.children = Array.from({ length: 24 }, () => new Thread(until, "open"));
        signal("ready");
        until("open");
      });
      until("ready");
      return Promise.race(state.children.slice(10, 14).map(child => child.asyncJoin())).catch(() => {});`;
    const { events, exitCode } = await run([body], [], { ...bunEnv, ...limits });
    expect([...new Set(events)]).toEqual([
      "RangeError: Thread could not be started",
      expect.stringMatching(/^ \d+ error/),
    ]);
    expect(exitCode).toBe(1);
  });

  test("fails the run however many there are", async () => {
    const events = [...Array(20).fill("error: lost"), " 20 errors"];
    expect(await run([`start(fail, 20); Bun.gc(true);`])).toEqual({ events, exitCode: 1 });
  });

  test.each(["--isolate", "--parallel=2"])("fails the run with %s", async flag => {
    expect(await run([`start(fail);`, ""], [flag])).toEqual({ events: ["error: lost", " 1 error"], exitCode: 1 });
  });

  test.each(["fail", "async () => fail()"])("is not reported again when its starter goes on: %s", async fn => {
    const events = ["error: lost", "next file", " 1 error"];
    expect(await run([`start(${fn});`, `${nextFile} return release();`])).toEqual({ events, exitCode: 1 });
  });

  test("fails the run if a listener rejects", async () => {
    const body = `process.once("uncaughtException", async error => { await 0; throw error; }); start(fail);`;
    expect(await run([body])).toEqual({ events: ["error: lost", " 1 error"], exitCode: 1 });
  });

  test("is not lost if its starter goes on during the report of another", async () => {
    const body = `
      process.once("uncaughtException", () => (signal("open"), state.starter.join()));
      start(async () => fail(), 2);`;
    expect(await run([body])).toEqual({ events: ["error: lost", " 1 error"], exitCode: 1 });
  });

  // Nothing shows that the file has ended, and the starter has a time limit from then on.
  const soon = (joins: string) => `start(fail, 1, children => (Bun.sleepSync(20), ${joins})); signal("open");`;

  test.serial("does not count if its starter is about to catch the error", async () => {
    const bodies = [last(soon("catches(children)")), `return release();`];
    expect(await run(bodies)).toEqual({ events: ["caught lost"], exitCode: 0 });
  });

  test.serial("fails the run if its starter is about to fail with the error", async () => {
    const body = last(`new Thread(() => { ${soon("catches(children), children[0].join()")} until("ready"); });`);
    expect(await run([body])).toEqual({ events: ["caught lost", "error: lost", " 1 error"], exitCode: 1 });
  });

  test.serial("does not make another error count that comes after the file", async () => {
    const joins = `catches(children), Bun.sleepSync(150), children = [new Thread(fail)], until("open", 2), catches(children)`;
    expect(await run([last(soon(joins)), `return release();`])).toEqual({
      events: ["caught lost", "caught lost"],
      exitCode: 0,
    });
  });

  test("still throws to a later join()", async () => {
    const events = ["error: lost", "caught lost", " 1 error"];
    expect(await run([`start(fail, 1, catches);`, `return release();`])).toEqual({ events, exitCode: 1 });
  });

  test("does not count if a later test of the file has it joined", async () => {
    const body = `start(fail, 1, catches); }); test("", () => { return release();`;
    expect(await run([body])).toEqual({ events: ["caught lost"], exitCode: 0 });
  });

  test("does not count if its starter has joined it and is blocked again", async () => {
    const afterwards = `children => (catches(children), signal("ready"), until("open", 2))`;
    const body = `start(fail, 1, ${afterwards}); signal("open"); until("ready");`;
    expect(await run([body])).toEqual({ events: ["caught lost"], exitCode: 0 });
  });
});

// Not concurrent: beside the compilations below, its eight busy threads take seconds to start.
test("the coverage report is made while threads call functions for the first time", async () => {
  const branches = Array.from(
    { length: 12 },
    (_, i) => `if (a === ${i}) { r += () => ${i}; } else { r ||= b => b ? a : r; }`,
  ).join(" ");
  const functions = Array.from({ length: 3000 }, () => `a => { let r = 0; ${branches} return a ? r : 0; }`);
  using dir = tempDir("threads-coverage", {
    "many.js": `export const all = [${functions.join(",\n")}];`,
    "one.test.js": `
      import { test } from "bun:test";
      import { all } from "./many.js";
      const started = new Int32Array(new SharedArrayBuffer(4));
      test("threads outlast the test", () => {
        for (let t = 0; t < 8; t++) new Thread(() => {
          Atomics.add(started, 0, 1);
          for (let i = t; ; i += 8) {
            all[i % all.length](i & 1);
            (0, eval)("a => a ? " + i + " : () => a")(i & 1);
          }
        });
        while (Atomics.load(started, 0) < 8);
      });`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--useJSThreads", "--coverage", "./one.test.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toMatch(/\| *\d+\.\d+ \|.*\n[^]* 1 pass\n 0 fail\n/);
  expect(exitCode).toBe(0);
});

const callsOfFakeTimers = [
  "useFakeTimers()",
  "useRealTimers()",
  "setSystemTime(0)",
  "advanceTimersByTime(1)",
  "advanceTimersByTimeAsync(1)",
  "advanceTimersToNextTimer()",
  "advanceTimersToNextTimerAsync()",
  "advanceTimersToNextFrame()",
  "runAllTimers()",
  "runAllTimersAsync()",
  "runOnlyPendingTimers()",
  "runOnlyPendingTimersAsync()",
  "runAllTicks()",
  "runAllImmediates()",
  'setTimerTickMode("manual")',
  "getTimerCount()",
  "clearAllTimers()",
];

const compiledRuns: Record<string, Record<string, string>> = {
  "import() waits for the factory of a mock that takes the original": {
    "value.js": `export const value = 1;`,
    "user.js": `export { value } from "./value.js";`,
    "one.test.js": `
      import { expect, test, vi } from "bun:test";
      test("mock", async () => {
        vi.doMock("./value.js", async original => ({ value: (await original()).value + 1 }));
        const user = await import("./user.js");
        expect(new Thread(() => user.value).join()).toBe(2);
      });`,
  },
  "require.cache lists a module that has nothing to run": {
    "constant.js": `export const seven = 7;`,
    "functions.js": `export function three() { return 3; }`,
    "one.test.js": `
      import { expect, test } from "bun:test";
      import { seven } from "./constant.js";
      import { three } from "./functions.js";
      const listed = Object.keys(require.cache).filter(key => /(constant|functions).js$/.test(key));
      test("cache", () => {
        expect(new Thread(() => 10).join()).toBe(seven + three());
        expect(listed).toHaveLength(2);
      });`,
  },
  "threads that require a CommonJS file get one run, and run one that throws again": {
    "once.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1; exports.value = {};`,
    "throws.cjs": `throw new RangeError();`,
    "one.test.js": `
      import { expect, test } from "bun:test";
      const distinct = fn => new Set(Array.from({ length: 4 }, () => new Thread(fn)).map(thread => thread.join())).size;
      test("require", () => {
        expect([distinct(() => require("./once.cjs").value), globalThis.runs]).toEqual([1, 1]);
        expect(distinct(() => { try { require("./throws.cjs"); } catch (error) { return error; } })).toBe(4);
      });`,
  },
  "a file that a test has rewritten loads modules that are not compiled": {
    "name.txt": "rewritten.cjs",
    "rewritten.cjs": `exports.types = "first";`,
    "one.test.js": `
      import { expect, test } from "bun:test";
      import fs from "node:fs";
      const text = "exports.types = [typeof process.stdout.cork, typeof require('net').Server].join();";
      test("rewritten", async () => {
        const path = require.resolve("./rewritten.cjs");
        expect(require("./rewritten.cjs").types).toBe(new Thread(() => "first").join());
        await fs.promises.writeFile(fs.readFileSync("name.txt", "utf8"), text);
        delete require.cache[path];
        expect(require("./rewritten.cjs").types).toBe("function,function");
      });`,
  },
  "the form in which a mocked module imports a data file is not the one that import() gets": {
    "data.txt": "the text",
    "mocked.mjs": `import path from "./data.txt" with { type: "file" }; export let value = path.length;`,
    "root.mjs": `import { value } from "./mocked.mjs"; export const seen = value;`,
    "one.test.js": `
      import { expect, mock, test } from "bun:test";
      test("form", async () => {
        mock.module("./mocked.mjs", () => ({ value: 0 }));
        expect((await import("./root.mjs")).seen).toBe(new Thread(() => 0).join());
        expect((await import("./data.txt", { with: { type: "text" } })).default).toBe("the text");
      });`,
  },
  "only the main thread can end a module mock": {
    "mocked.mjs": `export const value = "real";`,
    "one.test.js": `
      import { expect, test, vi } from "bun:test";
      test("dispose", async () => {
        const mock = vi.doMock("./mocked.mjs", () => ({ value: "mock" }));
        expect((await import("./mocked.mjs")).value).toBe("mock");
        for (const call of [() => mock[Symbol.dispose](), () => Bun.plugin.clearAll()]) {
          expect(() => new Thread(call).join()).toThrow(ConcurrentAccessError);
        }
        expect((await import("./mocked.mjs")).value).toBe("mock");
        mock[Symbol.dispose]();
        new Thread(() => Bun.plugin.clearAll()).join();
        expect((await import("./mocked.mjs")).value).toBe("real");
      });`,
  },
  "only the main thread can use fake timers": {
    "one.test.js": `
      import { expect, jest, test, vi } from "bun:test";
      test("clock", () => {
        jest.useFakeTimers({ now: 50_000 });
        for (const call of [() => jest.useFakeTimers(), () => vi.useFakeTimers(), () => jest.useRealTimers(), () => jest.setSystemTime(0), () => jest.advanceTimersByTime(1), () => jest.runAllTimers(), () => jest.clearAllTimers()]) {
          expect(() => new Thread(call).join()).toThrow(ConcurrentAccessError);
        }
        expect(Date.now()).toBe(50_000);
        jest.useRealTimers();
      });`,
  },
  "every call of the fake timers tells a thread why it is refused": {
    "one.test.js": `
      import { expect, jest, test, vi } from "bun:test";
      import { vi as vitest } from "vitest";
      const calls = [${["jest", "vi", "vitest"].flatMap(api => callsOfFakeTimers.map(call => `['${api}.${call}', () => ${api}.${call}]`))}];
      test("calls", async () => {
        const unexpected = [];
        for (const start of [() => jest.useFakeTimers(), () => jest.useRealTimers()]) {
          start();
          for (const [text, call] of calls) {
            const error = await new Thread(call).asyncJoin().catch(String);
            if (error !== "ConcurrentAccessError: Fake timers can only be used on the main thread") unexpected.push([text, error]);
          }
        }
        expect(unexpected).toEqual([]);
        jest.useFakeTimers({ now: 50_000 });
        const notRefused = new Thread(async () => [await vi.waitFor(() => 1), vi.isFakeTimers(), +vi.getMockedSystemTime()]);
        expect(await notRefused.asyncJoin()).toEqual([1, false, 50_000]);
        jest.useRealTimers();
      });`,
  },
  "a function that was assigned to Date.now makes way for the fake clock": {
    "one.test.js": `
      import { expect, jest, test } from "bun:test";
      test("clock", () => {
        Date.now = () => 5;
        expect(new Thread(Date.now).join()).toBe(5);
        jest.useFakeTimers({ now: 50_000 });
        expect(Date.now()).toBe(50_000);
        jest.useRealTimers();
        expect(Date.now()).toBe(5);
      });`,
  },
};

const flagsForMocks = (files: Record<string, string>) =>
  /\b(mock\.module|vi\.mock|vi\.doMock)\(/.test(Object.values(files).join()) ? ["--useJSThreads"] : [];

test.concurrent.each(Object.entries(compiledRuns))(
  "in a compiled run, %s",
  async (_, files) => {
    using dir = tempDir("threads-test-runner", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--aot", ...flagsForMocks(files), "./one.test.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual(endOfCompiledTestRun(1));
  },
  120_000,
);

const threads = [0, 1, 2, 3];
const rounds = Array.from({ length: 16 }, (_, round) => round);
// Spinning makes the threads leave together. It is bounded, or each thread that has no core would cost the others a whole time slice.
const meet = `
  const arrived = new Int32Array(new SharedArrayBuffer(400));
  globalThis.meet = step => {
    Atomics.add(arrived, step, 1);
    const endOfSpinning = Date.now() + 10;
    for (let spins = 1, seen; (seen = Atomics.load(arrived, step)) < ${threads.length}; spins++) {
      if (spins % 10_000 === 0 && Date.now() > endOfSpinning) Atomics.wait(arrived, step, seen, 1);
    }
  };
`;

describe("a thread that uses node:test is in the file that the main thread is in", () => {
  const testFile = `
    import { deepStrictEqual } from "node:assert";
    import { assert, beforeEach, mock, test } from "node:test";
    const api = (globalThis.api ??= { ofThread: () => "real", ofMain: () => "real" });
    // The first use in a file drops the mocks of the one before.
    new Thread(() => void mock.method(api, "ofThread", () => "mocked")).join();
    const atStart = api.ofMain();
    let hooks = 0;
    beforeEach(() => void hooks++);
    assert.register("custom", () => "registered");
    mock.method(api, "ofMain", () => "mocked");
    new Thread(() => void mock.fn()).join();
    test("state", t => {
      deepStrictEqual(
        [atStart, api.ofThread(), api.ofMain(), hooks, t.assert.custom?.()],
        ["real", "mocked", "mocked", 1, "registered"],
      );
    });`;
  const files = { "a.test.js": testFile, "b.test.js": testFile };

  test.concurrent("from source", async () => {
    using dir = tempDir("threads-test-runner", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--useJSThreads"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  test("in a compiled run", () => expectCompiledRunToPass(files), 120_000);
});

async function expectCompiledRunToPass(files: Record<string, string>, env = {}) {
  using dir = tempDir("threads-test-runner", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--aot", ...flagsForMocks(files)],
    env: { ...bunEnv, ...env },
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const testFiles = Object.keys(files).filter(name => name.endsWith(".test.js"));
  expect({ stderr, exitCode }).toEqual(endOfCompiledTestRun(testFiles.length));
}

test.concurrent.each([
  ["may leave the cache", `for (const key in require.cache) if (key.endsWith("other.js")) delete require.cache[key];`],
  ["imports a mock", `mock.module("./other.js", () => ({ other: 2 }));`],
])(
  "in a compiled run, threads make one instance of a module that %s",
  async (_, setup) => {
    const files: Record<string, string> = { "other.js": `export const other = 1;` };
    const functions = Array.from({ length: 60 }, (_, i) => `export function get${i}() { return state; }`).join("\n");
    for (const round of rounds) {
      files[`shared${round}.js`] = `
        import "./cycle${round}.js";
        export { other } from "./other.js";
        const state = {};
        export const own = state;
        ${functions}
      `;
      files[`cycle${round}.js`] = `import { get0 } from "./shared${round}.js"; globalThis.early = get0;`;
      for (const name of threads.map(thread => `${round}-${thread}`)) {
        files[`root${name}.js`] = `
          import "./first${name}.js";
          import { get59, own } from "./shared${round}.js";
          export const seen = [get59, get59(), own];
        `;
        files[`first${name}.js`] = `import "./meet${name}.js"; import "./root${name}.js"; globalThis.first = ${round};`;
        files[`meet${name}.js`] = `export {}; meet(${rounds.length + round});`;
      }
    }
    files["main.test.js"] = `
      import { expect, mock, test } from "bun:test";
      ${setup}
      ${meet}
      const loads = [${threads.map(thread => `[${rounds.map(round => `() => import("./root${round}-${thread}.js")`)}]`)}];
      async function loadAll(loads) {
        const seen = [];
        for (const [round, load] of loads.entries()) {
          meet(round);
          seen.push(...(await load()).seen);
        }
        return seen;
      }
      test("import", async () => {
        const seen = await Promise.all(loads.map(own => new Thread(() => loadAll(own)).asyncJoin()));
        expect(new Set(seen.flat()).size).toBe(${2 * rounds.length});
      });
    `;
    await expectCompiledRunToPass(files);
  },
  120_000,
);

test.concurrent(
  "in a compiled run, threads get one import.meta of a module that has been loaded again since",
  () => {
    const user = `export { other } from "./other.js"; export const getMeta = () => import.meta;`;
    const testFile = `
      import { expect, test, vi } from "bun:test";
      ${rounds.map(round => `import { getMeta as get${round} } from "./user${round}.js";`).join("\n")}
      vi.mock("./other.js", () => ({ other: 2 }));
      ${meet}
      test("import.meta", async () => {
        const earlier = [${rounds.map(round => `get${round}`)}];
        vi.resetModules();
        const later = await Promise.all([${rounds.map(round => `import("./user${round}.js")`)}]);
        expect(later.filter(({ getMeta }) => earlier.includes(getMeta))).toEqual([]);
        const readers = [${threads}].map(() => new Thread(() => earlier.map((get, round) => (meet(round), get()))));
        expect(new Set(readers.flatMap(reader => reader.join())).size).toBe(${rounds.length});
      });
    `;
    return expectCompiledRunToPass({
      ...Object.fromEntries(rounds.map(round => [`user${round}.js`, user])),
      "other.js": `export const other = 1;`,
      "a.test.js": testFile,
    });
  },
  120_000,
);

test.concurrent(
  "in a compiled run, a plugin is asked once for each import while Threads take turns in it",
  () => {
    const files = {
      "a.mjs": `export { value } from "./a.stand-in.mjs";`,
      "b.mjs": `export { value } from "./b.stand-in.mjs"; export { value as other } from "./c.stand-in.mjs";`,
      "a.stand-in.mjs": `export const value = 0;`,
      "b.stand-in.mjs": `export const value = 0;`,
      "c.stand-in.mjs": `export const value = 0;`,
      "real.mjs": `export const value = 1;`,
      "one.test.js": `
      import { expect, test } from "bun:test";
      import { join } from "node:path";
      const state = { step: 0 }, asked = [];
      const go = step => (Atomics.store(state, "step", Math.max(step, state.step)), Atomics.notify(state, "step"));
      function until(step) {
        for (let now; (now = Atomics.load(state, "step")) < step; ) Atomics.wait(state, "step", now);
      }
      test("plugin", async () => {
        Bun.plugin({
          name: "stand-ins",
          setup: build => void build.onResolve({ filter: /stand-in/ }, ({ path }) => {
            const turn = asked.push(path);
            if (turn === 1) go(1), until(2);
            if (turn === 3) go(2), until(3);
            return { path: join(import.meta.dir, "real.mjs") };
          }),
        });
        const threads = [
          new Thread(() => import("./a.mjs").finally(() => go(3))),
          new Thread(() => (until(1), import("./b.mjs"))),
        ];
        expect((await Promise.all(threads.map(thread => thread.asyncJoin()))).map(it => it.value)).toEqual([1, 1]);
        expect(asked).toEqual(["./a.stand-in.mjs", "./b.stand-in.mjs", "./c.stand-in.mjs"]);
      });`,
    };
    return expectCompiledRunToPass(files, { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" });
  },
  120_000,
);

test.concurrent.each(
  Object.entries({
    "an exception": `() => void new Thread(() => setImmediate(fail)).join()`,
    "a rejection": `() => new Thread(() => void Promise.resolve().then(fail)).join()`,
    "a number": `() => void new Thread(() => setImmediate(() => { throw 1; })).join()`,
    "before a collection": `() => { new Thread(() => void setImmediate(fail)).join(); Bun.gc(true); }`,
    "after an await": `async () => { await turn(); new Thread(() => setImmediate(fail)).join(); }`,
    "before done()": `done => void setImmediate(() => { new Thread(() => setImmediate(fail)).join(); done(); })`,
    "with asyncJoin()": `() => { const thread = new Thread(() => setImmediate(fail)); thread.join(); return thread.asyncJoin(); }`,
  }),
)("an uncaught error of a thread fails the test that has joined it: %s", (_, callback) =>
  expectOnlyItsTestToFail(callback),
);

test.concurrent.each([
  `fetch: fail`,
  `fetch: fail, development: true`,
  `routes: { "/": () => turn().then(fail) }`,
  `fetch: fail, error: fail`,
])("an error of a thread's server fails the test: %s", options =>
  expectOnlyItsTestToFail(`() => new Thread(async () => {
    using server = Bun.serve({ port: 0, development: false, ${options} });
    await (await fetch(server.url)).text();
  }).join()`),
);
