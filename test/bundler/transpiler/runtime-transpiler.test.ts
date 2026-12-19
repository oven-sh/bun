import { beforeEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";

test("use strict causes CommonJS", () => {
  const { stdout, exitCode } = Bun.spawnSync({
    cmd: [bunExe(), require.resolve("./use-strict-fixture.js")],
    env: bunEnv,
  });
  expect(stdout.toString()).toBe("function\n");
  expect(exitCode).toBe(0);
});

test("non-ascii regexp literals", () => {
  var str = "🔴11 54 / 10,000";
  expect(str.replace(/[🔵🔴,]+/g, "")).toBe("11 54 / 10000");
});

test("ascii regex with escapes", () => {
  expect(/^[-#!$@£%^&*()_+|~=`{}\[\]:";'<>?,.\/ ]$/).toBeInstanceOf(RegExp);
});

const readFromLiteral = { property: () => {} }.property;
test("a function keeps the name of the place it is written in", () => {
  const values = [() => ({ property() {} }).property, () => readFromLiteral, (unnamed = [() => {}][0]) => unnamed];
  expect(values.map(get => get().name)).toEqual(["property", "property", ""]);
});

test("a declaration in a switch case is there for the next case", () => {
  function fallThrough(key: number, seen: unknown[]) {
    switch (key) {
      case 0:
        const constant = 1;
        const list = Array.of(constant);
        list.push(2);
      case 1:
        seen.push(list, constant);
    }
    return seen;
  }
  expect(fallThrough(0, [])).toEqual([[1, 2], 1]);
});

test("an async generator awaits the undefined that it returns", async () => {
  async function* explicit() {
    return undefined;
  }
  async function* implicit() {
    return;
  }
  const order: string[] = [];
  await Promise.all(
    [explicit, implicit].map(async generator => (await generator().next(), order.push(generator.name))),
  );
  expect(order).toEqual(["implicit", "explicit"]);
});

test("an unused object literal converts its keys like a used one", () => {
  const log: string[] = [];
  const key: any = { toString: () => log.push("toString"), valueOf: () => log.push("valueOf") };
  ({ [Symbol.iterator]: 1, [key]: log.push("value") });
  ({
    ...log,
    get [key]() {
      return 1;
    },
  });
  expect(log.sort()).toEqual(["toString", "toString", "value"]);
});

test("reading a global that a browser may lack is a feature test", async () => {
  const names = "Atomics BigInt64Array BigUint64Array FinalizationRegistry Iterator SharedArrayBuffer WeakRef".split(
    " ",
  );
  const probes = names.map(name => `delete globalThis.${name}; try { ${name} } catch { console.log("${name}") }`);
  using dir = tempDir("feature-tests", { "index.js": probes.join("\n") });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir) });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim().split("\n")).toEqual(names);
  expect(exitCode).toBe(0);
});

test("an index into an array literal counts the items of a spread", () => {
  expect([[...[], 1][0], [...[], 1][1]]).toEqual([1, undefined]);
});

describe("// @bun", () => {
  beforeEach(() => {
    delete require.cache[require.resolve("./async-transpiler-entry")];
    delete require.cache[require.resolve("./async-transpiler-imported")];
  });

  test("async transpiler", async () => {
    const { default: value, hbs } = await import("./async-transpiler-entry");
    expect(value).toBe(42);
    expect(hbs).toBeString();
  });

  test("require()", async () => {
    const { default: value, hbs } = require("./async-transpiler-entry");
    expect(value).toBe(42);
    expect(hbs).toBeString();
  });

  test("synchronous", async () => {
    const { stdout, exitCode } = Bun.spawnSync({
      cmd: [bunExe(), require.resolve("./async-transpiler-imported")],
      cwd: import.meta.dir,
      env: bunEnv,
      stderr: "inherit",
      stdout: "pipe",
    });
    expect(stdout.toString()).toBe("Hello world!\n");
    expect(exitCode).toBe(0);
  });
});

describe("json imports", () => {
  test("require(*.json)", async () => {
    const {
      name,
      description,
      players,
      version,
      creator,
      default: defaultExport,
      ...other
    } = require("./runtime-transpiler-json-fixture.json");
    const obj = {
      "name": "Spiral 4v4 NS",
      "description": "4v4 unshared map. 4 spawns in a spiral. Preferred to play with 4v4 NS.",
      "version": "1.0",
      "creator": "Grand Homie",
      "players": [8, 8],
      default: { a: 1 },
    };
    expect({
      name,
      description,
      players,
      version,
      creator,
      default: defaultExport,
    }).toEqual(obj);
    expect(other).toEqual({});

    // This tests that importing and requiring when already in the cache keeps the state the same
    {
      const {
        name,
        description,
        players,
        version,
        creator,
        default: defaultExport,
        // @ts-ignore
      } = await import("./runtime-transpiler-json-fixture.json");
      const obj = {
        "name": "Spiral 4v4 NS",
        "description": "4v4 unshared map. 4 spawns in a spiral. Preferred to play with 4v4 NS.",
        "version": "1.0",
        "creator": "Grand Homie",
        "players": [8, 8],
        default: { a: 1 },
      };
      expect({
        name,
        description,
        players,
        version,
        creator,
        default: { a: 1 },
      }).toEqual(obj);
      // They should be strictly equal
      expect(defaultExport.players).toBe(players);
      expect(defaultExport).toEqual(obj);
    }

    delete require.cache[require.resolve("./runtime-transpiler-json-fixture.json")];
  });

  test("import(*.json)", async () => {
    const {
      name,
      description,
      players,
      version,
      creator,
      default: defaultExport,
      // @ts-ignore
    } = await import("./runtime-transpiler-json-fixture.json");
    delete require.cache[require.resolve("./runtime-transpiler-json-fixture.json")];
    const obj = {
      "name": "Spiral 4v4 NS",
      "description": "4v4 unshared map. 4 spawns in a spiral. Preferred to play with 4v4 NS.",
      "version": "1.0",
      "creator": "Grand Homie",
      "players": [8, 8],
      default: { a: 1 },
    };
    expect({
      name,
      description,
      players,
      version,
      creator,
      default: { a: 1 },
    }).toEqual(obj);
    // They should be strictly equal
    expect(defaultExport.players).toBe(players);
    expect(defaultExport).toEqual(obj);
  });

  test("should support comments in tsconfig.json", async () => {
    // @ts-ignore
    const { buildOptions, default: defaultExport } = await import("./tsconfig.with-commas.json");
    delete require.cache[require.resolve("./tsconfig.with-commas.json")];
    const obj = {
      "buildOptions": {
        "outDir": "dist",
        "baseUrl": ".",
        "paths": {
          "src/*": ["src/*"],
        },
      },
    };
    expect({
      buildOptions,
    }).toEqual(obj);
    // They should be strictly equal
    expect(defaultExport.buildOptions).toBe(buildOptions);
    expect(defaultExport).toEqual(obj);
  });

  test("should handle non-boecjts in tsconfig.json", async () => {
    // @ts-ignore
    const { default: num } = await import("./tsconfig.is-just-a-number.json");
    delete require.cache[require.resolve("./tsconfig.is-just-a-number.json")];
    expect(num).toBe(1);
  });

  test("should handle duplicate keys", async () => {
    // @ts-ignore
    expect((await import("./runtime-transpiler-fixture-duplicate-keys.json")).a).toBe("4");
  });
});

describe("with statement", () => {
  test("works", () => {
    const { exitCode } = Bun.spawnSync({
      cmd: [bunExe(), require.resolve("./with-statement-works.js")],
      cwd: import.meta.dir,
      env: bunEnv,
      stderr: "inherit",
      stdout: "inherit",
      stdin: "inherit",
    });

    expect(exitCode).toBe(0);
  });
});

test("math.pow", () => {
  function foo1(foo) {
    return 10 ** (foo / 20);
  }

  function foo2(foo) {
    return foo ** -0.5;
  }

  expect(foo1(-1) + "").toEqual("0.8912509381337456");
  expect(10 ** (-1 / 20) + "").toEqual("0.8912509381337456");
  expect(foo2(20.4) + "").toEqual("0.22140372138502384");
  expect(20.4 ** -0.5 + "").toEqual("0.22140372138502384");
});

describe("unterminated string literals in large files", () => {
  test("reports an unterminated string literal at the end of a large JavaScript file", async () => {
    using dir = tempDir("transpiler-long-unterminated-js", {
      "index.js": `var s = "${Buffer.alloc(1 << 20, "a").toString()}`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout).toBe("");
    expect(stderr).toContain("Unterminated string literal");
    expect(exitCode).toBe(1);
  });

  test("reports an unterminated string literal at the end of a large JSON file", async () => {
    using dir = tempDir("transpiler-long-unterminated-json", {
      "tsconfig.big.json": `{"name": "${Buffer.alloc(1 << 20, "a").toString()}`,
      "index.js": `require("./tsconfig.big.json");`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout).toBe("");
    expect(stderr).toContain("Unterminated string literal");
    expect(exitCode).toBe(1);
  });
});

// 2 GiB through the printer takes over 30 seconds on a debug or ASAN build.
test.skipIf(isDebug || isASAN)(
  "printing more than 2 GiB of modules in one process keeps the space after a keyword",
  async () => {
    using dir = tempDir("transpiler-printer-position", {
      "big.cjs": `module.exports = "${Buffer.alloc(1 << 20, "a").toString()}";`,
      "probe.cjs": `module.exports = function named() { return typeof named; };`,
      "index.cjs": `
        const big = require.resolve("./big.cjs");
        for (let i = 0; i < 2100; i++) {
          delete require.cache[big];
          module.children.length = 0;
          require(big);
          if (i % 50 === 0) Bun.gc(true);
        }
        console.log(require("./probe.cjs")());
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    expect(stdout).toBe("function\n");
    expect(exitCode).toBe(0);
  },
);

test.concurrent("a function named arguments in a switch replaces the arguments object once it runs", async () => {
  using dir = tempDir("arguments-in-switch", {
    "index.cjs": `
      function f(x) {
        const before = typeof arguments;
        switch (x) { case 1: function arguments() {} }
        return [before, typeof arguments];
      }
      module.exports = console.log(...f(1), ...f(2));
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.cjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "object function object object\n", stderr: "", exitCode: 0 });
});

test.concurrent("a block function named arguments does not change what default parameters see", async () => {
  using dir = tempDir("arguments-in-block", {
    "index.cjs": `
      const show = value => (typeof value === "object" ? Object.prototype.toString.call(value).slice(8, -1) : typeof value);
      const print = (name, values) => console.log(name, ...values.map(show));
      function closure(a, b = () => arguments) { const before = arguments; { function arguments() {} } return [before, b(), arguments]; }
      print("closure", closure(1));
      function store(a, b = value => (arguments = value)) { { function arguments() {} } b(1); return [arguments]; }
      print("store", store(1));
      function notReached(a, b = () => arguments) { arguments = 1; if (!a) { function arguments() {} } return [b(), arguments]; }
      print("not reached", notReached(1));
      function inSwitch(a, b = () => arguments) { switch (a) { case 1: function arguments() {} } return [b(), arguments]; }
      print("switch", inSwitch(1));
      function inWith(a, b = () => arguments) { with ({}) { { function arguments() {} } } return [b(), arguments]; }
      print("with", inWith(1));
      function evaluated(a, b = () => eval("arguments")) { "directive"; { function arguments() {} } return [b(), eval("arguments")]; }
      print("eval", evaluated(1));
      function pattern({ a }, b = () => arguments) { { function arguments() {} } return [b(), arguments]; }
      print("pattern", pattern({}));
      function parameter(arguments, b = () => arguments) { { function arguments() {} } return [b(), arguments]; }
      print("parameter", parameter(1));
      function* generator(a, b = value => (arguments = value)) { b(1); const before = arguments; { function arguments() {} } b(2); yield [before, arguments]; }
      print("generator", generator(1).next().value);
      function around(a, b = () => arguments) { const arrow = () => { { function arguments() {} } return arguments; }; arguments = 1; return [arrow(), b(), arguments]; }
      print("arrow", around(1));
      const object = { method(a, b = () => arguments) { { function arguments() {} } return [b(), arguments]; } };
      print("method", object.method(1));
      async function withoutAwait(a, b = () => arguments) { { function arguments() {} } return [b(), arguments]; }
      async function withAwait(a, b = () => arguments) { await 0; { function arguments() {} } return [b(), arguments]; }
      withoutAwait(1).then(values => print("async", values)).then(() => withAwait(1)).then(values => print("await", values));
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.cjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim().split("\n")).toEqual([
    "closure Arguments Arguments function",
    "store function",
    "not reached Arguments number",
    "switch Arguments function",
    "with Arguments function",
    "eval Arguments function",
    "pattern Arguments function",
    "parameter number number",
    "generator Arguments function",
    "arrow function number number",
    "method Arguments function",
    "async Arguments function",
    "await Arguments function",
  ]);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  `if (process.env?.MODE !== "a") require("node:path")`,
  `if (process?.env.MODE === "a"); else require("node:path")`,
  `process.env?.MODE !== "a" && require("node:path")`,
  `process.env?.MODE || require("node:path")`,
  `process.env?.MODE ? 0 : require("node:path")`,
  `switch (process.env?.MODE) { case "b": module.require("node:path") }`,
  `if ((process.env?.MODE || "b") !== "a") require("node:path")`,
  `const mode = process.env?.MODE || "b"; if (mode !== "a") require("node:path")`,
  `(process.env?.MODE || "b") ?? require("node:path")`,
  `if (process.env?.MODE !== "a") console.log(__dirname)`,
  `if (process.env?.MODE !== "a") module.exports = 1`,
  `if (process.env?.MODE !== "a") return`,
])("a define that is read with ?. keeps a file CommonJS: %s", async code => {
  using dir = tempDir("define-keeps-commonjs", {
    "index.js": `${code};\nconsole.log(typeof (function () { return this })());`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), `--define=process.env.MODE="a"`, "index.js"],
    cwd: String(dir),
    env: { ...bunEnv, MODE: "a" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "object\n", stderr: "", exitCode: 0 });
});

test.concurrent.each([
  `if (process.env?.MODE && false) module.exports = 1`,
  `if (process.env?.MODE || true); else module.exports = 1`,
  `if (process.env?.MODE, false) module.exports = 1`,
  `if (process.env?.MODE !== "a") module.require("node:path")`,
])("a define that is read with ?. leaves an .mjs file an ES module: %s", async code => {
  using dir = tempDir("define-keeps-esm", {
    "index.mjs": `${code};\nconsole.log(typeof (function () { return this })());`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), `--define=process.env.MODE="a"`, "index.mjs"],
    cwd: String(dir),
    env: { ...bunEnv, MODE: "a" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "undefined\n", stderr: "", exitCode: 0 });
});
