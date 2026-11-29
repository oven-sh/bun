import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// While the fetch that an import() started for a module is in flight, every later import() of the module waits on
// that fetch. The module loader asks the fetch hook once, so the file is read and transpiled once.
test("concurrent dynamic imports of the same module both resolve", async () => {
  using dir = tempDir("concurrent-dyn-import", {
    "shared.ts": `export const heavy = "H";`,
    "modules.ts": `import { heavy } from "./shared";\nexport const lazy = heavy + "-lazy";`,
    "entry.mjs": `
      const first = import("./modules.ts");
      const second = import("./modules.ts");
      const [a, b] = await Promise.all([first, second]);
      if (a.lazy !== "H-lazy" || b.lazy !== "H-lazy") throw new Error("wrong value");
      console.log("ok");
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("ok");
  expect(exitCode).toBe(0);
});

async function run(files: Record<string, string>, args = ["entry.mjs"]) {
  using dir = tempDir("concurrent-dyn-import", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// https://github.com/oven-sh/bun/issues/49718
test.concurrent("concurrent import() calls of one file settle in call order", async () => {
  const { stdout, stderr, exitCode } = await run({
    "dep.mjs": `export const value = 1;`,
    "tla.mjs": `await null; export const value = 2;`,
    "dep.cjs": `module.exports = { value: 3 };`,
    "entry.mjs": `
      for (const file of ["./dep.mjs", "./tla.mjs", "./dep.cjs"]) {
        const order = [];
        await Promise.all(Array.from({ length: 16 }, (_, i) => import(file).then(() => order.push(i))));
        console.log(file, order.join(","));
      }
    `,
  });
  const inOrder = Array.from({ length: 16 }, (_, i) => i).join(",");
  expect(stderr).toBe("");
  expect(stdout).toBe(`./dep.mjs ${inOrder}\n./tla.mjs ${inOrder}\n./dep.cjs ${inOrder}\n`);
  expect(exitCode).toBe(0);
});

// Each onLoad() call returns a promise that the test resolves by hand, the last call first.
// A loader that fetched once for each import() would settle the imports in that order.
test.concurrent("import() calls made while a module loads wait on that load, in call order", async () => {
  const { stdout, stderr, exitCode } = await run({
    "dep.mjs": `export const value = "disk";`,
    "entry.mjs": `
      const pending = [];
      Bun.plugin({
        name: "held",
        setup(build) {
          build.onLoad({ filter: /dep\\.mjs$/ }, () => {
            const { promise, resolve } = Promise.withResolvers();
            const n = pending.length + 1;
            pending.push(() => resolve({ contents: "globalThis.evaluated = (globalThis.evaluated ?? 0) + 1; export const value = " + n + ";", loader: "js" }));
            return promise;
          });
        },
      });
      const order = [];
      const imports = [];
      const add = i => imports.push(import("./dep.mjs").then(ns => (order.push(i), ns)));
      add(0);
      add(1);
      await null;
      add(2);
      queueMicrotask(() => add(3));
      await new Promise(resolve => setImmediate(resolve));
      add(4);
      const loads = pending.length;
      for (const resolve of pending.reverse()) resolve();
      const namespaces = await Promise.all(imports);
      console.log(JSON.stringify({
        loads,
        order,
        values: namespaces.map(ns => ns.value),
        sameNamespace: namespaces.every(ns => ns === namespaces[0]),
        evaluated: globalThis.evaluated,
      }));
    `,
  });
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    loads: 1,
    order: [0, 1, 2, 3, 4],
    values: [1, 1, 1, 1, 1],
    sameNamespace: true,
    evaluated: 1,
  });
  expect(exitCode).toBe(0);
});

test.concurrent(
  "concurrent import() calls of one module run its onLoad() or build.module() callback once",
  async () => {
    const { stdout, stderr, exitCode } = await run({
      "object.mjs": ``,
      "settled.mjs": ``,
      "pending.mjs": ``,
      "entry.mjs": `
      const runs = {};
      const count = name => (runs[name] = (runs[name] ?? 0) + 1);
      const source = name => ({ contents: "export const name = " + JSON.stringify(name) + ";", loader: "js" });
      Bun.plugin({
        name: "counter",
        setup(build) {
          build.onLoad({ filter: /object\\.mjs$/ }, () => (count("object"), source("object")));
          build.onLoad({ filter: /settled\\.mjs$/ }, () => (count("settled"), Promise.resolve(source("settled"))));
          build.onLoad({ filter: /pending\\.mjs$/ }, async () => {
            count("pending");
            await null;
            await null;
            return source("pending");
          });
          build.module("virtual:sync", () => (count("virtual:sync"), { exports: { name: "virtual:sync" }, loader: "object" }));
          build.module("virtual:async", async () => {
            count("virtual:async");
            await null;
            return { exports: { name: "virtual:async" }, loader: "object" };
          });
        },
      });
      const names = {};
      for (const specifier of ["./object.mjs", "./settled.mjs", "./pending.mjs", "virtual:sync", "virtual:async"]) {
        const namespaces = await Promise.all(Array.from({ length: 8 }, () => import(specifier)));
        names[specifier] = [...new Set(namespaces.map(ns => ns.name))];
        // The module is registered now, so this import() fetches nothing.
        await import(specifier);
      }
      console.log(JSON.stringify({ runs, names }));
    `,
    });
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      runs: { "object": 1, "settled": 1, "pending": 1, "virtual:sync": 1, "virtual:async": 1 },
      names: {
        "./object.mjs": ["object"],
        "./settled.mjs": ["settled"],
        "./pending.mjs": ["pending"],
        "virtual:sync": ["virtual:sync"],
        "virtual:async": ["virtual:async"],
      },
    });
    expect(exitCode).toBe(0);
  },
);

// The error of a failed load is for the import() that started the load. An import() that waited on it loads the module
// again, as it does when it starts after the failure.
test.concurrent("when a load fails, the import() calls that waited on it load the module again", async () => {
  const { stdout, stderr, exitCode } = await run({
    "dep.mjs": `export const value = "disk";`,
    "entry.mjs": `
      class LoadError extends Error {
        name = "LoadError";
        code = "E_LOAD";
      }
      let loads = 0;
      Bun.plugin({
        name: "fails-once",
        setup(build) {
          build.onLoad({ filter: /dep\\.mjs$/ }, async () => {
            const n = ++loads;
            await null;
            if (n === 1) throw new LoadError("load " + n + " failed", { cause: "cause " + n });
            return { contents: "export const value = " + n + ";", loader: "js" };
          });
        },
      });
      const order = [];
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) => import("./dep.mjs").finally(() => order.push(i))),
      );
      const error = results[0].reason;
      console.log(JSON.stringify({
        order,
        outcomes: results.map(result => result.status === "fulfilled" ? result.value.value : result.reason.message),
        error: { isLoadError: error instanceof LoadError, name: error.name, code: error.code, cause: error.cause },
        sameNamespace: results[1].value === results[2].value && results[2].value === results[3].value,
        loads,
      }));
    `,
  });
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({
    order: [0, 1, 2, 3],
    outcomes: ["load 1 failed", 2, 2, 2],
    error: { isLoadError: true, name: "LoadError", code: "E_LOAD", cause: "cause 1" },
    sameNamespace: true,
    loads: 2,
  });
  expect(exitCode).toBe(0);
});

test.concurrent(
  "when every load fails, each import() is rejected with an error of its own, in call order",
  async () => {
    const { stdout, stderr, exitCode } = await run({
      "dep.mjs": `export const value = "disk";`,
      "entry.mjs": `
      class LoadError extends Error {
        code = "E_LOAD";
      }
      let loads = 0;
      let fails = true;
      Bun.plugin({
        name: "fails",
        setup(build) {
          build.onLoad({ filter: /dep\\.mjs$/ }, async () => {
            const n = ++loads;
            await null;
            if (fails) throw new LoadError("load " + n + " failed");
            return { contents: "export const value = " + n + ";", loader: "js" };
          });
        },
      });
      const order = [];
      const results = await Promise.allSettled(
        Array.from({ length: 3 }, (_, i) => import("./dep.mjs").finally(() => order.push(i))),
      );
      fails = false;
      const retried = await import("./dep.mjs");
      console.log(JSON.stringify({
        order,
        messages: results.map(result => result.reason.message),
        areLoadErrors: results.every(result => result.reason instanceof LoadError && result.reason.code === "E_LOAD"),
        retried: retried.value,
      }));
    `,
    });
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      order: [0, 1, 2],
      messages: ["load 1 failed", "load 2 failed", "load 3 failed"],
      areLoadErrors: true,
      retried: 4,
    });
    expect(exitCode).toBe(0);
  },
);

test.concurrent(
  "concurrent import() calls of a file with a syntax error all reject, and a fixed file loads",
  async () => {
    const { stdout, stderr, exitCode } = await run({
      "bad.mjs": `export const value = ;`,
      "entry.mjs": `
      import { writeFileSync } from "node:fs";
      const order = [];
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) => import("./bad.mjs").finally(() => order.push(i))),
      );
      writeFileSync(new URL("./bad.mjs", import.meta.url), "export const value = 1;");
      const fixed = await import("./bad.mjs");
      console.log(JSON.stringify({ order, statuses: results.map(result => result.status), fixed: fixed.value }));
    `,
    });
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      order: [0, 1, 2, 3],
      statuses: ["rejected", "rejected", "rejected", "rejected"],
      fixed: 1,
    });
    expect(exitCode).toBe(0);
  },
);

// A module is a path and a type, so these are two modules with a load each.
test.concurrent("concurrent import() calls of one path with different types stay separate modules", async () => {
  const { stdout, stderr, exitCode } = await run({
    "data.json": `{"a":1}`,
    "entry.mjs": `
      const order = [];
      const load = (i, options) => import("./data.json", options).then(ns => (order.push(i), ns.default));
      const text = { with: { type: "text" } };
      const values = await Promise.all([load(0), load(1, text), load(2), load(3, text)]);
      console.log(JSON.stringify({ values, order: order.toSorted() }));
    `,
  });
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({ values: [{ a: 1 }, `{"a":1}`, { a: 1 }, `{"a":1}`], order: [0, 1, 2, 3] });
  expect(exitCode).toBe(0);
});

// require() cannot wait for the fetch that the import() calls started, so it fetches for itself.
// The import() calls keep their place in line behind the first fetch.
test.concurrent(
  "require() of a module whose import() is in flight returns its exports, and the import() calls settle in call order",
  async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "esm.mjs": `globalThis.evaluated = (globalThis.evaluated ?? 0) + 1; export const v = "esm";`,
        "entry.cjs": `
        const order = [];
        const imports = Array.from({ length: 4 }, (_, i) => import("./esm.mjs").then(ns => (order.push(i), ns)));
        const required = require("./esm.mjs");
        Promise.all(imports).then(namespaces => {
          console.log(JSON.stringify({
            required: required.v,
            order,
            sameNamespace: namespaces.every(ns => ns === namespaces[0]) && namespaces[0].v === required.v,
            evaluated: globalThis.evaluated,
          }));
        });
      `,
      },
      ["entry.cjs"],
    );
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ required: "esm", order: [0, 1, 2, 3], sameNamespace: true, evaluated: 1 });
    expect(exitCode).toBe(0);
  },
);

// The callback has returned its promise, so the load is in flight, and the import() waits on it.
test.concurrent(
  "import() of a module from its own onLoad() callback, behind an await, waits on that load",
  async () => {
    const { stdout, stderr, exitCode } = await run({
      "dep.mjs": `export const value = "disk";`,
      "entry.mjs": `
      let loads = 0;
      let inner;
      Bun.plugin({
        name: "self",
        setup(build) {
          build.onLoad({ filter: /dep\\.mjs$/ }, async args => {
            const n = ++loads;
            await null;
            inner ??= import(args.path);
            return { contents: "export const value = " + n + ";", loader: "js" };
          });
        },
      });
      const outer = await import("./dep.mjs");
      console.log(JSON.stringify({ loads, value: outer.value, sameNamespace: (await inner) === outer }));
    `,
    });
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ loads: 1, value: 1, sameNamespace: true });
    expect(exitCode).toBe(0);
  },
);

test.concurrent("mock.module() replaces a module after concurrent import() calls loaded it once", async () => {
  const { stdout, stderr, exitCode } = await run(
    {
      "mod.mjs": `export const v = "real";`,
      "mocked.test.ts": `
        import { expect, mock, test } from "bun:test";
        let loads = 0;
        Bun.plugin({
          name: "counter",
          setup(build) {
            build.onLoad({ filter: /mod\\.mjs$/ }, () => {
              loads++;
              return { contents: 'export const v = "real";', loader: "js" };
            });
          },
        });
        test("mock.module() after a shared load", async () => {
          const order = [];
          const namespaces = await Promise.all(
            Array.from({ length: 4 }, (_, i) => import("./mod.mjs").then(ns => (order.push(i), ns))),
          );
          expect(order).toEqual([0, 1, 2, 3]);
          expect(namespaces.map(ns => ns.v)).toEqual(["real", "real", "real", "real"]);
          expect(loads).toBe(1);
          mock.module("./mod.mjs", () => ({ v: "mocked" }));
          expect((await import("./mod.mjs")).v).toBe("mocked");
          expect(loads).toBe(1);
        });
      `,
    },
    ["test", "mocked.test.ts"],
  );
  expect(stderr).toContain("1 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

// helper.mjs is fetched, has its record, and waits for dep.mjs when the third import() is called. The first two reached
// helper.mjs before it had a record.
test.concurrent(
  "an import() of a module whose imports are loading settles behind the earlier import() calls",
  async () => {
    const { stdout, stderr, exitCode } = await run({
      "dep.mjs": `export const dep = "disk";`,
      "helper.mjs": `import { dep } from "./dep.mjs"; export const value = dep;`,
      "entry.mjs": `
      const requested = Promise.withResolvers();
      const held = Promise.withResolvers();
      Bun.plugin({
        name: "held",
        setup(build) {
          build.onLoad({ filter: /dep\\.mjs$/ }, () => {
            requested.resolve();
            return held.promise;
          });
        },
      });
      const order = [];
      const add = i => import("./helper.mjs").then(ns => (order.push(i), ns.value));
      const imports = [add(0), add(1)];
      await requested.promise;
      imports.push(add(2));
      held.resolve({ contents: "export const dep = 1;", loader: "js" });
      console.log(JSON.stringify({ values: await Promise.all(imports), order }));
    `,
    });
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ values: [1, 1, 1], order: [0, 1, 2] });
    expect(exitCode).toBe(0);
  },
);

// bun:test drops the fetch that an import() has in flight where the next import() of the module has to reach the
// fetch hook: the modules were reset, the module got a mock or lost it, or the test file ended.
test.concurrent(
  "bun test: an import() does not wait on a fetch from before a reset, a mock change or the end of a file",
  async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "held.mjs": `export const value = "real";`,
        "mocked.mjs": `export const value = "real";`,
        "left.mjs": `export const value = "real";`,
        "a.test.ts": `
        import { expect, mock, test, vi } from "bun:test";

        const loads: Record<string, Array<() => void>> = {};
        Bun.plugin({
          name: "held",
          setup(build) {
            build.onLoad({ filter: /(held|left)\\.mjs$/ }, args => {
              const name = args.path.endsWith("held.mjs") ? "held" : "left";
              const n = (loads[name] ??= []).length + 1;
              // The next test file loads left.mjs from the disk.
              if (name === "left" && n > 1) return undefined;
              const { promise, resolve } = Promise.withResolvers<any>();
              loads[name].push(() => resolve({ contents: "export const value = " + n + ";", loader: "js" }));
              return promise;
            });
          },
        });

        test("vi.resetModules() while an import() is in flight: the next import() loads the module again", async () => {
          const first = import("./held.mjs");
          const joined = import("./held.mjs");
          expect(loads.held.length).toBe(1);
          vi.resetModules();
          const second = import("./held.mjs");
          expect(loads.held.length).toBe(2);
          loads.held[1]();
          expect((await second).value).toBe(2);
          loads.held[0]();
          expect([(await first).value, (await joined).value]).toEqual([2, 2]);
        });

        test("a mock laid while an import() is in flight: the next import() gets the mock", async () => {
          vi.resetModules();
          const real = import("./held.mjs");
          const release = loads.held.at(-1)!;
          mock.module("./held.mjs", () => ({ value: "mock" }));
          expect((await import("./held.mjs")).value).toBe("mock");
          release();
          await real;
          mock.restore();
        });

        test("a mock removed while its factory runs: the next import() gets the module", async () => {
          const called = Promise.withResolvers<void>();
          const gate = Promise.withResolvers<{ value: string }>();
          vi.doMock("./mocked.mjs", () => (called.resolve(), gate.promise));
          const underMock = import("./mocked.mjs");
          await called.promise;
          vi.doUnmock("./mocked.mjs");
          expect((await import("./mocked.mjs")).value).toBe("real");
          gate.resolve({ value: "mock" });
          await underMock;
        });

        test("an import() is left in flight when the file ends", () => {
          void import("./left.mjs");
          expect(loads.left.length).toBe(1);
        });
      `,
        "b.test.ts": `
        import { expect, test } from "bun:test";

        test("the next test file loads a module that the last one left in flight", async () => {
          expect((await import("./left.mjs")).value).toBe("real");
        });
      `,
      },
      ["test", "./a.test.ts", "./b.test.ts"],
    );
    expect(stderr).toContain(" 5 pass\n 0 fail\n");
    expect(stdout).toContain("bun test");
    expect(exitCode).toBe(0);
  },
);
