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

// Not concurrent: the two threads have to run at the same moment.
describe.each(["0", "1"])("spies, JIT %s", jit => {
  async function expectToPrint(source: string, expected: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", source],
      env: { ...bunEnv, BUN_JSC_useJSThreadsJIT: jit },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  }

  test.each([
    ["spies on it", false],
    ["spies on it and deletes it", true],
  ])("a thread reads the prototype of a new mock while another %s", async (_, deletes) => {
    const source = `
      import { mock, spyOn } from "bun:test";
      const state = { fn: mock(), reads: 0 };
      const reader = new Thread(() => {
        let wrong = 0;
        state.reads++;
        for (let fn, last; (fn = Atomics.load(state, "fn")); last = fn) {
          if (fn === last) continue;
          const { prototype } = fn;
          if (prototype === undefined ? !${deletes} : Object(prototype).constructor !== fn) wrong++;
          state.reads++;
        }
        return wrong;
      });
      while (!Atomics.load(state, "reads"));
      for (const end = performance.now() + 1000; state.reads < 2000 && performance.now() < end; ) {
        const fn = (state.fn = mock());
        spyOn(fn, "prototype", "get");
        if (${deletes}) delete fn.prototype;
      }
      Atomics.store(state, "fn", null);
      console.log(reader.join());`;
    await expectToPrint(source, "0\n");
  });

  test.each([
    ["looks for", `Object.hasOwn(buffer, "INSPECT_MAX_BYTES")`],
    ["stores to", `(buffer.INSPECT_MAX_BYTES = state.uses) === buffer.INSPECT_MAX_BYTES`],
  ])("a thread %s a native property while another restores it", async (_, isRight) => {
    const source = `
      import { vi } from "bun:test";
      import buffer from "node:buffer";
      const state = { isDone: false, uses: 0 };
      const other = new Thread(() => {
        let wrong = 0;
        for (state.uses++; !Atomics.load(state, "isDone"); state.uses++) if (!(${isRight})) wrong++;
        return wrong;
      });
      while (!Atomics.load(state, "uses"));
      for (let overlaps = 0, end = performance.now() + 1000; overlaps < 5000 && performance.now() < end; ) {
        const before = Atomics.load(state, "uses");
        vi.spyOn(buffer, "INSPECT_MAX_BYTES", "get").mockRestore();
        if (Atomics.load(state, "uses") !== before) overlaps++;
      }
      Atomics.store(state, "isDone", true);
      console.log(other.join());`;
    await expectToPrint(source, "0\n");
  });

  const storesAndReads = `(object.x = state.uses) === object.x`;
  test.each([
    ["a setter", `accessors`, `spyOn(object, "x", "set").mockRestore()`, storesAndReads],
    ["a getter", `accessors`, `spyOn(object, "x", "get").mockRestore()`, storesAndReads],
    ["an inherited setter", `Object.create(accessors)`, `spyOn(object, "x", "set"), mock.restore()`, storesAndReads],
    ["a global variable", `Object.assign(globalThis, { x: 1 })`, `spyOn(object, "x").mockRestore()`, `x === 1`],
    ["a value", `{ x: 1 }`, `spyOn(object, "x").mockRestore()`, `object.x === 1`],
  ])("a thread uses %s while another restores it", async (_, object, spyAndRestore, isRight) => {
    const source = `
      import { mock, spyOn } from "bun:test";
      const state = { isDone: false, uses: 0, x: 0 };
      const accessors = { get x() { return state.x; }, set x(value) { state.x = value; } };
      const object = ${object};
      const other = new Thread(() => {
        let wrong = 0;
        for (state.uses++; !Atomics.load(state, "isDone"); state.uses++) if (!(${isRight})) wrong++;
        return wrong;
      });
      while (!Atomics.load(state, "uses"));
      for (let overlaps = 0, end = performance.now() + 1000; overlaps < 2000 && performance.now() < end; ) {
        const before = Atomics.load(state, "uses");
        ${spyAndRestore};
        if (Atomics.load(state, "uses") !== before) overlaps++;
      }
      Atomics.store(state, "isDone", true);
      console.log(other.join());`;
    await expectToPrint(source, "0\n");
  });

  test.concurrent("a restored spy calls the original only as an accessor, and only on another thread", async () => {
    const source = `
      import { spyOn } from "bun:test";
      const object = { get x() { return "original"; }, method: () => "original", get served() { return this.method; } };
      const elsewhere = fn => new Thread(fn).join();
      const spy = spyOn(object, "x", "get").mockReturnValue("mocked").mockReset();
      console.log(elsewhere(() => object.x));
      spy.mockRestore();
      console.log(elsewhere(() => spy.call(object)), spy.mock.calls.length);
      const method = spyOn(object, "method").mockRestore();
      console.log(spy.call(object), elsewhere(() => spy()), elsewhere(() => method.call(object)));
      const served = spyOn(object, "served").mockRestore();
      console.log(elsewhere(() => served.call(object)));

      const traps = {};
      const proxy = (globalThis.kept = new Proxy(object, traps));
      const stuck = spyOn(proxy, "x", "get");
      traps.defineProperty = () => false;
      try { stuck.mockRestore(); } catch { console.log(elsewhere(() => object.x), stuck.mock.calls.length); }`;
    await expectToPrint(source, "undefined\noriginal 0\nundefined undefined undefined\nundefined\nundefined 1\n");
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

// Not concurrent: the two threads have to run at the same moment.
test("two threads that read import.meta.env first get the same object", async () => {
  // With --isolate, each file has its own.
  const source = `
    import { expect, test } from "bun:test";
    test("same", () => {
      const gate = { arrived: 0 };
      const holders = [...Array(20).fill({ env: 0 }), import.meta];
      const read = () => holders.map((holder, round) => {
        for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 2 * (round + 1); );
        return holder.env;
      }).pop();
      const other = new Thread(read);
      expect(read() === other.join()).toBe(true);
    });`;
  using dir = tempDir(
    "threads-env",
    Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${i}.test.js`, source])),
  );
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--useJSThreads", "--isolate"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 10 pass\n 0 fail\n");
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
  "Threads each require() a module from disk while their import() of it is pending": {
    "mocked.js": "export {};",
    "one.test.js": `
      import "./mocked.js";
      import { mock, test } from "bun:test";
      import { writeFileSync } from "node:fs";
      import { resolve } from "node:path";
      // With a mock the threads share the loader.
      mock.module("./mocked.js", () => ({}));
      test("loads", async () => {
        const state = { isDone: false };
        // It stops them between the steps of a load.
        const collector = new Thread(() => { while (!Atomics.load(state, "isDone")) Bun.gc(true); });
        const load = async id => {
          for (let i = 0; i < 20; i++) {
            const name = id + "-" + i + ".mjs", path = resolve(name);
            writeFileSync("imported-" + name, "export {};");
            writeFileSync(path, 'import "./imported-' + name + '"; export default ' + i);
            const imported = import(path);
            for (let ticks = i % 10; ticks--; ) await 0;
            if (require(path).default !== i || (await imported).default !== i) throw new Error(name);
          }
        };
        await Promise.all(Array.from({ length: 24 }, (_, id) => new Thread(load, id).asyncJoin())).finally(() => {
          Atomics.store(state, "isDone", true);
          return collector.asyncJoin();
        });
      }, 100_000);`,
  },
  "the getters of CommonJS files run no more often when their loads overlap on one native thread": {
    ...Object.fromEntries(
      ["alone", "first", "second"].flatMap(name => [
        [
          `${name}.cjs`,
          `Object.defineProperty(exports, "value", { enumerable: true, get: () => globalThis.reads.${name}++ });
           require("./${name}-0.mjs");
           globalThis.hooks.${name}?.();`,
        ],
        ...[0, 1, 2, 3].map(i => [`${name}-${i}.mjs`, `import * as all from "./${name}.cjs"; export { all };`]),
        [`${name}.mjs`, `import "./${name}-1.mjs"; import "./${name}-2.mjs"; export { all } from "./${name}-3.mjs";`],
      ]),
    ),
    "mocked.mjs": `export default 1;`,
    "one.test.js": `
      import { expect, mock, test } from "bun:test";
      mock.module("./mocked.mjs", () => ({ default: 2 }));
      test("loads", async () => {
        await import("./mocked.mjs");
        const steps = new Int32Array(new SharedArrayBuffer(12));
        const go = i => (Atomics.store(steps, i, 1), Atomics.notify(steps, i)), until = i => Atomics.wait(steps, i, 0);
        const reads = (globalThis.reads = { alone: 0, first: 0, second: 0 });
        globalThis.hooks = { first: () => (go(0), until(1)), second: () => (go(1), until(2)) };
        const second = new Thread(() => (until(0), require("./second.mjs")));
        const first = new Thread(() => [require("./alone.mjs"), require("./first.mjs"), go(2)]);
        globalThis.loaded = [first.join(), second.join()];
        expect(reads.alone).toBeGreaterThan(0);
        expect(reads).toEqual({ alone: reads.alone, first: reads.alone, second: reads.alone });
      });`,
  },
  "a module that re-exports a mock has all its names while another thread loads it too": {
    "barrel.mjs": `export * from "./mocked.mjs";`,
    "mocked.mjs": `export * from "./leaf.mjs"; export * from "./dynamic.cjs"; export const own = 1;`,
    "leaf.mjs": `export const x = 1;`,
    "dynamic.cjs": `globalThis.hook?.(); module.exports = Object.defineProperty({}, "dynamic", { enumerable: true, get: () => 1 });`,
    "one.test.js": `
      import { expect, mock, test } from "bun:test";
      const steps = new Int32Array(new SharedArrayBuffer(16));
      const go = i => (Atomics.store(steps, i, 1), Atomics.notify(steps, i)), until = (i, ms) => Atomics.wait(steps, i, 0, ms);
      test("loads", async () => {
        mock.module("./mocked.mjs", importOriginal => ({ own: 2 }));
        require("./mocked.mjs");
        // Nothing shows that the thread has begun to wait for this file.
        globalThis.hook = () => (go(0), until(1, 300));
        const load = () => Object.keys(require("./barrel.mjs")).join();
        const thread = new Thread(() => (until(0), load()));
        expect([load(), await thread.asyncJoin()]).toEqual(["dynamic,own,x", "dynamic,own,x"]);
      });`,
  },
  "a factory ends before that of its import() runs, while a thread's import() waits for it": {
    ...Object.fromEntries(["a", "b", "c"].map(name => [`${name}.mjs`, `export const value = 1;`])),
    "one.test.js": `
      import { expect, mock, test } from "bun:test";
      const steps = new Int32Array(new SharedArrayBuffer(16));
      const go = i => (Atomics.store(steps, i, 1), Atomics.notify(steps, i)), until = (i, ms) => Atomics.wait(steps, i, 0, ms);
      test("loads", async () => {
        const order = [];
        let inner;
        mock.module("./a.mjs", () => ({ value: 2 }));
        mock.module("./b.mjs", () => {
          // Nothing shows that the thread has begun to wait for this factory.
          go(1), until(2), until(3, 200);
          inner = import("./c.mjs");
          return { value: order.push("b") };
        });
        mock.module("./c.mjs", () => ({ value: order.push("c") }));
        const thread = new Thread(() => [import("./a.mjs"), go(0), until(1), go(2)][0]);
        until(0);
        await import("./b.mjs");
        await Promise.all([inner, thread.asyncJoin()]);
        expect(order).toEqual(["b", "c"]);
      });`,
  },
};

const flagsForMocks = (files: Record<string, string>) =>
  /\b(mock\.module|vi\.mock|vi\.doMock)\(/.test(Object.values(files).join()) ? ["--useJSThreads"] : [];

test.concurrent.each(Object.entries(compiledRuns))(
  "in a compiled run, %s",
  async (name, files) => {
    using dir = tempDir("threads-test-runner", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--aot", ...flagsForMocks(files), "./one.test.js"],
      env: name.endsWith("on one native thread")
        ? { ...bunEnv, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }
        : bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual(endOfCompiledTestRun(1));
  },
  120_000,
);

test.concurrent(
  "in a compiled run, a thread does not use up the mock that a helper of an earlier test file installs",
  async () => {
    using dir = tempDir("threads-test-runner", {
      "mocked.js": `export const value = "real";`,
      "helper.js": `import { vi } from "bun:test"; vi.doMock("./mocked.js", () => ({ value: "mock" }));`,
      "one.test.js": `import { test } from "bun:test"; test("one", () => void require("./helper.js"));`,
      "two.test.js": `
        import { expect, test } from "bun:test";
        test("two", () => {
          expect(() => new Thread(() => require("./helper.js")).join()).toThrow("Only the main thread");
          require("./helper.js");
          expect(require("./mocked.js").value).toBe("mock");
        });`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--aot", "--useJSThreads", "./one.test.js", "./two.test.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual(endOfCompiledTestRun(2));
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

  // Not concurrent: beside the compilations above, its tests can run into their timeout.
  test("from source", async () => {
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
