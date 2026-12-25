import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { commandsIn, helpers, many } from "./compiled-modules";
import { endOfCompiledTestRun } from "./compiled-test-run";

const dir = tempDir("threads-compiled-modules-test-runs", {});
const { run } = commandsIn(() => dir);

afterAll(() => dir[Symbol.dispose]());

// `bun test --aot` gives its tests five seconds, so these do not share the processors with other compilations.
test.serial(
  "threads import through the loader at once in a test run",
  async () => {
    const names = Array.from({ length: isDebug || isASAN ? 40 : 200 }, (_, index) => `lib${index}`);
    using tests = tempDir("threads-compiled-loader", {
      // With a require() of its importer, even one that never runs, a graph goes through the loader that all threads share.
      ...Object.fromEntries(
        names.flatMap(name => [
          [`${name}.mjs`, `import "./${name}.cjs"; export const name = "${name}";`],
          [`${name}.cjs`, `exports.ran = true; if (process.env.NEVER) require("./${name}.mjs");`],
        ]),
      ),
      "helpers.cjs": helpers,
      "a.test.js": `
        import { expect, test } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        const loads = [${names.map(name => `() => import("./${name}.mjs")`)}];
        const arrived = new Int32Array(1);
        function work(part) {
          const pending = loads.filter((_, i) => i % 4 === part).map(load => load());
          signal("all"), until("all", 4), Atomics.add(arrived, 0, 1);
          for (const end = performance.now() + 20; Atomics.load(arrived, 0) < 4 && performance.now() < end; );
          return Promise.all(pending);
        }
        test("imports", async () => {
          const loaded = await Promise.all([...[1, 2, 3].map(part => new Thread(work, part).asyncJoin()), work(0)]);
          expect(new Set(loaded.flat()).size).toBe(loads.length);
        });`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
  "threads wait for the factory of a mock, in each realm of a test run",
  async () => {
    const testFile = (factory: string) => `
      import { expect, mock, test } from "bun:test";
      import { inParallel, until } from "./helpers.cjs";
      mock.module("./mocked.mjs", ${factory});
      test("mock", async () => {
        expect(await Promise.all(inParallel(async () => (await import("./above.mjs")).seen))).toEqual(Array(4).fill("mock"));
      });`;
    using tests = tempDir("threads-compiled-mocks", {
      "helpers.cjs": helpers,
      "mocked.mjs": `export const value = "real";`,
      "above.mjs": `import { value } from "./mocked.mjs"; export const seen = value;`,
      "sync.test.js": testFile(`() => (until("all", 4), { value: "mock" })`),
      "async.test.js": testFile(`async () => (until("all", 4), await new Promise(setImmediate), { value: "mock" })`),
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads", "--isolate")).toMatchObject(
      endOfCompiledTestRun(2),
    );
  },
  120_000,
);

test.serial(
  "an import() of a CommonJS file that is running stays pending when a thread finishes another load",
  async () => {
    using tests = tempDir("threads-compiled-running-file", {
      "helpers.cjs": helpers,
      "running.cjs": `require("./imports-running.mjs"); globalThis.whileRunning(); exports.late = 2;`,
      "imports-running.mjs": `globalThis.pending = import("./running.cjs"); export {};`,
      "mocked.mjs": `export const value = 0;`,
      "other.mjs": `import { value } from "./mocked.mjs"; import "./other.cjs"; export const seen = value;`,
      "other.cjs": `exports.ran = true; if (process.env.NEVER) require("./other.mjs");`,
      "a.test.js": `
        import { expect, test, vi } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        test("imports", async () => {
          vi.doMock("./mocked.mjs", () => ({ value: 1 }));
          let thread, status;
          globalThis.whileRunning = () => {
            thread = new Thread(() => import("./other.mjs").finally(() => setImmediate(signal, "loaded")));
            until("loaded");
            status = Bun.peek.status(globalThis.pending);
          };
          await import("./running.cjs");
          expect([status, (await globalThis.pending).late, (await thread.asyncJoin()).seen]).toEqual(["pending", 2, 1]);
        });`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads", "--isolate")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.serial.each(["without", "after"])(
  "threads import the same modules in a compiled test run, %s a mock",
  async when => {
    const rounds = Array.from({ length: 20 }, (_, round) => round);
    const files: Record<string, string> = {
      "mocked.mjs": `export const value = 1;`,
      "main.test.js": `
        import { expect, mock, test } from "bun:test";
        ${when === "after" ? `mock.module("./mocked.mjs", () => ({ value: 2 })); await import("./mocked.mjs");` : ""}
        const rounds = [${rounds.map(round => `[() => import("./a${round}.mjs"), () => import("./b${round}.mjs")]`).join()}];
        const count = async load => Object.keys(await load()).length;
        test("counts", async () => {
          for (const [a, b] of rounds) {
            const threads = Array.from({ length: 8 }, (_, i) => new Thread(() => count(i % 2 ? a : b)).asyncJoin());
            expect(await Promise.all(threads)).toEqual([80, 40, 80, 40, 80, 40, 80, 40]);
          }
        });`,
    };
    for (const round of rounds) {
      const exportsFrom = (first: number) =>
        Array.from({ length: 40 }, (_, i) => `export * from "./m${round}_${first + i}.mjs";`).join("");
      for (let i = 0; i < 80; i++) files[`m${round}_${i}.mjs`] = `export const v${i} = ${i};`;
      files[`file${round}.cjs`] = `if (globalThis.never) require("./a${round}.mjs");`;
      files[`a${round}.mjs`] = `import "./file${round}.cjs"; ${exportsFrom(0)}`;
      files[`b${round}.mjs`] = `export * from "./a${round}.mjs"; ${exportsFrom(40)}`;
    }
    using own = tempDir("threads-compiled-test-run-imports", files);
    const flags = when === "after" ? ["--useJSThreads"] : [];
    expect(await run(bunExe(), "test", `--cwd=${own}`, "--aot", ...flags)).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
  "threads have loads of their own in a compiled test run without mocks",
  async () => {
    using tests = tempDir("threads-compiled-own-loads", {
      "main.test.js": `
        import { expect, test } from "bun:test";
        import { main, thread } from "./start.cjs";
        const isOnMain = Thread.current === main;
        test("start", async () => expect([isOnMain, await thread.asyncJoin()]).toEqual([true, 1]));
        test("cycle", async () => {
          new Thread(() => require("./file.cjs")).join();
          expect((await import("./file.cjs")).late).toBe(2);
        });`,
      "start.cjs": `exports.main = Thread.current; (exports.thread = new Thread(() => require("./other.mjs").value)).join();`,
      "other.mjs": `import "./start.cjs"; export const value = 1;`,
      "file.cjs": `exports.early = 1; exports.late = require("./back.mjs").early + 1;`,
      "back.mjs": `import * as file from "./file.cjs"; export const early = file.early;`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(2));
  },
  120_000,
);

test.serial(
  "a file that registers a plugin and throws on a thread keeps its error in a compiled test run",
  async () => {
    using tests = tempDir("threads-compiled-registers", {
      "main.test.js": `
        import { expect, test } from "bun:test";
        const load = () => import("./registers.cjs").catch(error => error.message);
        test("once", async () => expect([await new Thread(load).asyncJoin(), await load()]).toEqual(["1", "1"]));`,
      "registers.cjs": `
        exports.run = globalThis.runs = (globalThis.runs ?? 0) + 1;
        Bun.plugin({ setup(build) { build.onResolve({ filter: /nothing$/ }, () => {}); } });
        throw new Error(exports.run);`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial.skipIf(!isASAN || !isLinux).each([
  ["Thread", `new Thread(load).asyncJoin()`],
  [
    "Worker",
    `new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./worker.js", import.meta.url));
      let result;
      worker.onmessage = event => (result = event.data);
      worker.onerror = event => reject(event.message);
      worker.addEventListener("close", () => resolve(result));
    })`,
  ],
])(
  "what plugins have resolved for a %s is freed with its VM",
  async (_, start) => {
    using tests = tempDir("threads-compiled-resolutions", {
      // The import fails before it uses the answer for original.mjs, which stays in the table.
      "load.js": `
        const fail = build => void build.onLoad({ filter: /middle.mjs$/ }, () => { throw new Error("refused"); });
        const redirect = () => (Bun.plugin({ setup: fail }), { path: require.resolve("./other.mjs") });
        Bun.plugin({ setup: build => void build.onResolve({ filter: /original.mjs$/ }, redirect) });
        export const load = () => import("./root.mjs").catch(error => error.message);`,
      "worker.js": `import { load } from "./load.js"; postMessage(await load());`,
      "main.test.js": `
        import { expect, test } from "bun:test";
        import { load } from "./load.js";
        test("loads", async () => expect(await ${start}).toBe("refused"), 60_000);`,
      "root.mjs": `import "./middle.mjs";`,
      "middle.mjs": `import "./last.mjs";`,
      "last.mjs": `import "./original.mjs";`,
      "original.mjs": `export {};`,
      "other.mjs": `export {};`,
    });
    const checkingLeaks = [
      "env",
      "Malloc=1",
      "BUN_DESTRUCT_VM_ON_EXIT=1",
      `ASAN_OPTIONS=${bunEnv.ASAN_OPTIONS}:detect_leaks=1`,
      `LSAN_OPTIONS=print_suppressions=0:suppressions=${join(import.meta.dir, "../../../leaksan.supp")}`,
    ];
    const result = await run(...checkingLeaks, bunExe(), "test", `--cwd=${tests}`, "--aot");
    expect(result, result.stderr).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

const mockOf = (name: string) =>
  `import { mock } from "bun:test"; mock.module("${name}", async () => (await new Promise(setImmediate), { EOL: "replaced" }));`;
test.serial.each([
  ["a mock of a file", "./original.mjs", mockOf("./original.mjs")],
  ["a mock of a built-in module", "node:os", mockOf("node:os")],
  ["a mock of a missing package", "missing", mockOf("missing")],
  [
    "a plugin's redirect",
    "./original.mjs",
    `Bun.plugin({ setup: build => void build.onResolve({ filter: /original.mjs$/ }, () => ({ path: require.resolve("./other.mjs") })) });`,
  ],
])(
  "a thread sees %s below a possible cycle in a compiled test run",
  async (_, specifier, preload) => {
    using tests = tempDir("threads-compiled-replaced", {
      "preload.js": preload,
      "main.test.js": `
        import { expect, test } from "bun:test";
        test("seen", async () => expect(await new Thread(async () => (await import("./root.mjs")).seen).asyncJoin()).toBe("replaced"));`,
      "root.mjs": `import "./back.cjs"; import { EOL } from "${specifier}"; export const seen = EOL;`,
      "back.cjs": `if (globalThis.never) require("./root.mjs");`,
      "original.mjs": `export const EOL = "original";`,
      "other.mjs": `export const EOL = "replaced";`,
    });
    const flags = preload.includes("mock.module") ? ["--useJSThreads"] : [];
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", ...flags, "--preload=./preload.js")).toMatchObject(
      endOfCompiledTestRun(1),
    );
  },
  120_000,
);

test.serial(
  "another thread in the file of a pending factory is not taken for the factory",
  async () => {
    const testFile = (starts: string, asks: string) => `
      import { expect, mock, test } from "bun:test";
      const here = fn => fn(), thread = fn => new Thread(fn).asyncJoin();
      const state = { started: false, asked: false };
      const until = async name => { while (!Atomics.load(state, name)) await new Promise(setImmediate); };
      mock.module("./mocked.mjs", async () => {
        await new Promise(setImmediate);
        Atomics.store(state, "started", true);
        await until("asked");
        return { value: "mock of " + (await thread(() => import("./mocked.mjs"))).value };
      });
      test("mock", async () => {
        const first = ${starts}(() => import("./mocked.mjs"));
        const second = ${asks}(async () => {
          await until("started");
          const loading = import("./mocked.mjs");
          Atomics.store(state, "asked", true);
          return loading;
        });
        expect([(await first).value, (await second).value]).toEqual(["mock of real", "mock of real"]);
      });`;
    using tests = tempDir("threads-compiled-mocks", {
      "mocked.mjs": `export const value = "real";`,
      "main-starts.test.js": testFile("here", "thread"),
      "main-asks.test.js": testFile("thread", "here"),
      "threads.test.js": testFile("thread", "thread"),
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot", "--useJSThreads", "--isolate")).toMatchObject(
      endOfCompiledTestRun(3),
    );
  },
  120_000,
);

test.serial(
  "imports settle when the plugins of a compiled test run are cleared in the middle of them",
  async () => {
    const rounds = Array.from({ length: isDebug || isASAN ? 10 : 80 }, (_, round) => round);
    const requires = (...names: string[]) =>
      `step(); ${names.map(name => `try { require("./${name}"); } catch { step(); }`).join(" ")} step();`;
    const cycle = {
      "a.mjs": `import "./b.mjs"; import "./c.cjs"; step();`,
      "b.mjs": `import "./e.mjs"; import "./d.cjs"; step();`,
      "c.cjs": requires("a.mjs", "d.cjs", "e.mjs"),
      "d.cjs": requires("e.mjs", "c.cjs"),
      "e.mjs": `import "./a.mjs"; step();`,
    };
    using tests = tempDir("threads-compiled-cleared-plugins", {
      ...Object.fromEntries(rounds.map(round => [round, cycle])),
      "main.test.js": `
        import { test } from "bun:test";
        const spin = () => { for (const end = performance.now() + Math.random() * 0.4; performance.now() < end; ); };
        let counts;
        globalThis.step = () => { if (!Atomics.add(counts, 0, 1)) Bun.plugin.clearAll(); spin(); };
        async function settle(load) {
          Atomics.add(counts, 1, 1);
          while (Atomics.load(counts, 1) < 3);
          spin();
          try { await load(); } catch {}
        }
        test("rounds", async () => {
          for (const [own, ...others] of [${rounds.map(it => `[() => import("./${it}/d.cjs"), () => require("./${it}/d.cjs"), () => import("./${it}/a.mjs")]`)}]) {
            counts = new Int32Array(2);
            Bun.plugin({ setup: build => void build.onResolve({ filter: /nothing$/ }, () => {}) });
            await Promise.all([...others.map(load => new Thread(settle, load).asyncJoin()), settle(own)]);
          }
        }, 30_000);`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
  "a namespace keeps a private field that a thread adds during spyOn()",
  async () => {
    const files = many.slice(0, isDebug || isASAN ? 60 : 200);
    using tests = tempDir("threads-spied-namespace", {
      ...Object.fromEntries(files.map(file => [file, `exports.value = 1; exports.method = () => {};`])),
      "spy.test.mjs": `
        import { expect, spyOn, test } from "bun:test";
        ${files.map((file, i) => `import * as namespace${i} from "./${file}";`).join("\n")}
        globalThis.namespaces = [${files.map((_, i) => `namespace${i}`)}];
        class Base { constructor(object) { return object; } }
        class Stamp extends Base { #field; static has = object => #field in object; }
        test("rounds", () => {
          // A namespace that a cache has read gets another structure at every change of its exports.
          for (const namespace of namespaces) for (let i = 0; i < 20; i++) expect(namespace.value).toBe(1);
          const spied = [0], stamped = [0];
          const thread = new Thread(() => {
            try {
              namespaces.forEach((namespace, i) => {
                while (Atomics.load(spied, 0) === i) Atomics.wait(spied, 0, i);
                new Stamp(namespace);
                Atomics.store(stamped, 0, i + 1);
              });
            } finally {
              Atomics.store(stamped, 0, -1);
            }
          });
          namespaces.forEach((namespace, i) => {
            Atomics.store(spied, 0, i + 1);
            Atomics.notify(spied, 0);
            while (Atomics.load(stamped, 0) === i) spyOn(namespace, "method").mockRestore();
          });
          thread.join();
          expect(namespaces.filter(namespace => !Stamp.has(namespace)).length).toBe(0);
        });`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial(
  "vi.dynamicImportSettled() does not wait for a blocked thread that has a callback on the import",
  async () => {
    using tests = tempDir("threads-compiled-loader", {
      "lib.mjs": `await globalThis.gate.promise;`,
      "helpers.cjs": helpers,
      "a.test.js": `
        import { test, vi } from "bun:test";
        import { signal, until } from "./helpers.cjs";
        test("imports", async () => {
          globalThis.gate = Promise.withResolvers();
          const loading = import("./lib.mjs");
          const thread = new Thread(() => (loading.then(() => {}), signal("added"), until("settled")));
          until("added");
          const settled = vi.dynamicImportSettled();
          gate.resolve();
          await settled;
          signal("settled");
          await thread.asyncJoin();
        });`,
    });
    expect(await run(bunExe(), "test", `--cwd=${tests}`, "--aot")).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

test.serial.each([
  ["an object", `JSON.parse("{}")`, "change()"],
  ["Object.prototype", "Object.prototype", "new Thread(change).join()"],
])(
  "%s of an earlier test file changes while a thread sleeps that has not run that file's code",
  async (_, prototype, runChange) => {
    const look = `prototype => {
      const object = (globalThis.kept = { __proto__: prototype, a: 1 });
      try {
        if (Date.now()) object.added = "own";
      } catch (error) {
        return error.name + " " + object.deleted;
      }
      return object.added + " " + object.deleted;
    }`;
    using tests = tempDir("threads-compiled-earlier-prototype", {
      "a.test.js": `
        import { test } from "bun:test";
        test("leaves a prototype", () => {
          const prototype = Object.defineProperty(${prototype}, "deleted", { value: "there", configurable: true });
          Bun.s3.kept = { prototype, lookInEarlierFile: ${look} };
        });`,
      "b.test.js": `
        import { expect, test } from "bun:test";
        test("changes it", () => {
          const { prototype, lookInEarlierFile } = Bun.s3.kept, look = ${look};
          const often = look => [...new Set(Array.from({ length: 100 }, () => look(prototype)))].join();
          const lock = new Lock(), condition = new Condition();
          let state = "starting";
          const thread = new Thread(() => {
            const before = often(look);
            lock.hold(() => {
              state = "asleep";
              condition.notify();
              while (state !== "awake") condition.wait(lock);
            });
            return [before, often(look), often(lookInEarlierFile)];
          });
          const change = () => lock.hold(() => {
            while (state !== "asleep") condition.wait(lock);
            Object.defineProperty(prototype, "added", { value: "read-only" });
            // Empties the thread's free lists. A release build notices an allocation in its heap only then.
            Bun.gc(true);
            delete prototype.deleted;
            state = "awake";
            condition.notify();
          });
          ${runChange};
          expect(thread.join()).toEqual(["own there", "TypeError undefined", "TypeError undefined"]);
        });`,
    });
    const args = ["--aot", "--useJSThreads", "--isolate", "./a.test.js", "./b.test.js"];
    expect(await run(bunExe(), "test", `--cwd=${tests}`, ...args)).toMatchObject(endOfCompiledTestRun(2));
  },
  120_000,
);
