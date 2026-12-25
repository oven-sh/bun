// TC39 proposal-defer-import-eval (Stage 3) — static `import defer * as ns from "..."`
// https://tc39.es/proposal-defer-import-eval/
// TC39 proposal-source-phase-imports (Stage 3): `import source x from "..."` and `import.source("...")`
// https://tc39.es/proposal-source-phase-imports/

import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, type DirectoryTree } from "harness";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
const ADD_WASM = Buffer.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03, 0x02,
  0x01, 0x00, 0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20,
  0x01, 0x6a, 0x0b,
]);

// (module (import "./does-not-exist.js" "f" (func)) (func unreachable) (start 1))
const IMPORTING_WASM = Buffer.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00, 0x02, 0x19, 0x01, 0x13, 0x2e,
  0x2f, 0x64, 0x6f, 0x65, 0x73, 0x2d, 0x6e, 0x6f, 0x74, 0x2d, 0x65, 0x78, 0x69, 0x73, 0x74, 0x2e, 0x6a, 0x73, 0x01,
  0x66, 0x00, 0x00, 0x03, 0x02, 0x01, 0x00, 0x08, 0x01, 0x01, 0x0a, 0x05, 0x01, 0x03, 0x00, 0x00, 0x0b,
]);

// The magic number and the version of a module, then bytes that are no section.
const INVALID_WASM = Buffer.concat([
  Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
  Buffer.from("garbage"),
]);

async function run(
  files: DirectoryTree,
  entry = "main.js",
  args: string[] = [],
  { env, stdin }: { env?: Record<string, string>; stdin?: string } = {},
) {
  using dir = tempDir("import-defer", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args, entry],
    env: { ...bunEnv, ...env },
    cwd: String(dir),
    stdin: stdin === undefined ? undefined : Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("import defer", () => {
  test("defers module evaluation until a property is accessed", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as ns from "./dep.js";
        console.log("before access");
        console.log("value:", ns.value);
        console.log("after access");
        console.log("add:", ns.add(1, 2));
      `,
      "dep.js": `
        console.log("dep evaluated");
        export const value = 42;
        export function add(a, b) { return a + b; }
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "before access",
      "dep evaluated",
      "value: 42",
      "after access",
      "add: 3",
    ]);
    expect(exitCode).toBe(0);
  });

  test("does not re-evaluate on subsequent access", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as ns from "./dep.js";
        console.log(ns.x);
        console.log(ns.x);
        console.log(ns.y);
      `,
      "dep.js": `
        console.log("dep evaluated");
        export const x = 1;
        export const y = 2;
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["dep evaluated", "1", "1", "2"]);
    expect(exitCode).toBe(0);
  });

  test("reading Symbol.toStringTag does not trigger evaluation", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as ns from "./dep.js";
        console.log(ns[Symbol.toStringTag]);
        console.log("---");
        console.log(ns.value);
      `,
      "dep.js": `
        console.log("dep evaluated");
        export const value = 7;
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["Deferred Module", "---", "dep evaluated", "7"]);
    expect(exitCode).toBe(0);
  });

  test("evaluation is triggered by 'in' and Object.keys", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as a from "./a.js";
        import defer * as b from "./b.js";
        console.log("before");
        console.log("has:", "value" in a);
        console.log("keys:", Object.keys(b).sort().join(","));
      `,
      "a.js": `console.log("a evaluated"); export const value = 1;`,
      "b.js": `console.log("b evaluated"); export const x = 1; export const y = 2;`,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "before",
      "a evaluated",
      "has: true",
      "b evaluated",
      "keys: x,y",
    ]);
    expect(exitCode).toBe(0);
  });

  test("throwing module re-throws on each access", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as ns from "./throws.js";
        for (let i = 0; i < 2; i++) {
          try {
            void ns.value;
            console.log("unreachable");
          } catch (e) {
            console.log("caught:", e.message);
          }
        }
      `,
      "throws.js": `
        throw new Error("boom");
        export const value = 1;
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["caught: boom", "caught: boom"]);
    expect(exitCode).toBe(0);
  });

  test("same module imported at both evaluation and defer phase", async () => {
    // The eager import runs the module before main; the deferred namespace
    // shares the already-evaluated module.
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import * as eager from "./dep.js";
        import defer * as lazy from "./dep.js";
        console.log("main start");
        console.log("eager:", eager.value);
        console.log("lazy:", lazy.value);
      `,
      "dep.js": `
        console.log("dep evaluated");
        export const value = 1;
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["dep evaluated", "main start", "eager: 1", "lazy: 1"]);
    expect(exitCode).toBe(0);
  });

  test("deferred module with an async transitive dependency evaluates the async dep eagerly", async () => {
    // Per spec, GatherAsynchronousTransitiveDependencies: modules reachable
    // from a defer-phase request that contain top-level await are evaluated
    // up-front so the deferred namespace can be satisfied synchronously.
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as ns from "./dep.js";
        console.log("main start");
        console.log("value:", ns.value);
      `,
      "dep.js": `
        import { ready } from "./tla.js";
        console.log("dep evaluated");
        export const value = ready;
      `,
      "tla.js": `
        console.log("tla start");
        await Promise.resolve();
        console.log("tla done");
        export const ready = "ok";
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "tla start",
      "tla done",
      "main start",
      "dep evaluated",
      "value: ok",
    ]);
    expect(exitCode).toBe(0);
  });

  test("re-export of a deferred namespace is a local export", async () => {
    // `import defer * as ns; export { ns }` exports the *deferred* namespace
    // object as a local binding — it does not turn into a namespace re-export,
    // so the target stays unevaluated until touched.
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import { ns } from "./middle.js";
        console.log("main start");
        console.log("value:", ns.value);
      `,
      "middle.js": `
        import defer * as ns from "./dep.js";
        console.log("middle evaluated");
        export { ns };
      `,
      "dep.js": `
        console.log("dep evaluated");
        export const value = 5;
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["middle evaluated", "main start", "dep evaluated", "value: 5"]);
    expect(exitCode).toBe(0);
  });

  test("import defer with import attributes", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import defer * as data from "./data.json" with { type: "json" };
        console.log("before");
        console.log(data.default.hello);
      `,
      "data.json": JSON.stringify({ hello: "world" }),
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["before", "world"]);
    expect(exitCode).toBe(0);
  });

  test("import.defer()", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.cjs": `
          const name = "./b" + globalThis.String(".js");
          Promise.all([import.defer("./a.js"), import.defer(name)]).then(([a, b]) => {
            console.log(typeof module);
            console.log(b.value + a.value);
          });
        `,
        "a.js": `console.log("a"); export const value = 1;`,
        "b.js": `console.log("b"); export const value = 2;`,
      },
      "main.cjs",
    );
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "object\nb\na\n3\n", stderr: "", exitCode: 0 });
  });

  test("works in .ts files", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.ts": `
          import defer * as ns from "./dep.ts";
          console.log("before");
          console.log(ns.value);
        `,
        "dep.ts": `
          console.log("dep evaluated");
          export const value: number = 9;
        `,
      },
      "main.ts",
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["before", "dep evaluated", "9"]);
    expect(exitCode).toBe(0);
  });

  test("namespace only referenced in dead code keeps the deferred binding", async () => {
    // TS unused-import trimming would normally strip the `* as ns` binding
    // when the namespace is only referenced in a dead branch, leaving a bare
    // side-effect import. For `import defer` that is (a) syntactically
    // invalid (`import defer"./x"`) and (b) semantically wrong — it would
    // eagerly evaluate a module the user asked to defer. The binding must be
    // preserved; since nothing touches it at runtime, the module is linked
    // but never evaluated.
    const { stdout, stderr, exitCode } = await run(
      {
        "main.ts": `
          import defer * as ns from "./dep.ts";
          if (false) { console.log(ns.value); }
          console.log("main");
        `,
        "dep.ts": `
          console.log("dep evaluated");
          export const value = 1;
        `,
      },
      "main.ts",
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["main"]);
    expect(exitCode).toBe(0);
  });

  // A macro import and an import of "bun:bundle" are replaced while the file is transpiled, so there is nothing to defer.
  test.each([
    ["a macro", `import defer * as ns from "./macro.ts" with { type: "macro" }; console.log(ns.one());`, "1"],
    ["a macro: specifier", `import defer * as ns from "macro:./macro.ts"; console.log(ns.one());`, "1"],
    [
      "a specifier that bunfig.toml remaps to a macro",
      `import defer * as ns from "remapped"; console.log(ns.default.value);`,
      "from the package",
    ],
    ["bun:bundle", `import defer * as ns from "bun:bundle"; console.log("main evaluated");`, "main evaluated"],
  ])("%s can be imported with import defer", async (_, code, expected) => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": code,
      "macro.ts": `export function one() { return 1; }`,
      "bunfig.toml": `[macros]\n"remapped" = { "default" = "./macro.ts" }\n`,
      "node_modules/remapped/package.json": `{ "name": "remapped", "main": "index.js" }`,
      "node_modules/remapped/index.js": `exports.value = "from the package";`,
    });
    expect(stderr).toBe("");
    // A debug build also prints "[macro] call <name>" to stdout.
    expect(stdout.split("\n").filter(line => line && !line.startsWith("[macro]"))).toEqual([expected]);
    expect(exitCode).toBe(0);
  });

  describe("'defer' remains a valid identifier", () => {
    test("import defer from '...' (default binding)", async () => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          import defer from "./dep.js";
          console.log(defer);
        `,
        "dep.js": `
          console.log("dep evaluated");
          export default "hello";
        `,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["dep evaluated", "hello"]);
      expect(exitCode).toBe(0);
    });

    test("import defer, { x } from '...'", async () => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          import defer, { x } from "./dep.js";
          console.log(defer, x);
        `,
        "dep.js": `
          console.log("dep evaluated");
          export default "D";
          export const x = "X";
        `,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["dep evaluated", "D X"]);
      expect(exitCode).toBe(0);
    });

    test("import { defer } from '...'", async () => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          import { defer } from "./dep.js";
          console.log(defer);
        `,
        "dep.js": `export const defer = 123;`,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["123"]);
      expect(exitCode).toBe(0);
    });
  });

  test.each([
    `import source x from "x";`,
    `import source source from "x";`,
    `import source from from "x";`,
    `import source x from "x" with { type: "json" };`,
    `import source from "x";\nsource();`,
    `import.source("x");`,
    `import.source(x, y);`,
    `import.defer("x", { with: { type: "json" } });`,
    `import.defer(x, y());`,
    `new (import.defer(x));`,
  ])("transpiler preserves %j", code => {
    expect(new Bun.Transpiler({ loader: "js", trimUnusedImports: true }).transformSync(code)).toBe(code + "\n");
  });

  test.each([
    [`import source * as x from "x"`, `Expected "from" but found "*"`],
    [`import source { x } from "x"`, `Expected "from" but found "{"`],
    [`import source x, { y } from "x"`, `Expected "from" but found ","`],
    [`import s\\u006furce x from "x"`, `Expected "from" but found "x"`],
    [`import.d\\u0065fer("x")`, `Expected "meta" but found "d\\u0065fer"`],
    [`import.source.x`, `Expected "(" but found "."`],
    [`new import.defer("x")`, `Cannot use an "import" expression here without parentheses`],
  ])("transpiler rejects %j", async (code, message) => {
    const error: any = await new Bun.Transpiler({ loader: "js" }).transform(code).catch(error => error);
    expect((error.errors?.[0] ?? error).message).toStartWith(message);
  });

  test("the REPL keeps the phase and the type of an import", () => {
    const code = new Bun.Transpiler({ replMode: true, minifyWhitespace: true }).transformSync(
      `import source a from "a"; import defer * as b from "b"; import c from "c" with { type: "text" }`,
    );
    expect(code.match(/import.*?\)/g)).toEqual([
      `import.source("a")`,
      `import.defer("b")`,
      `import("c",{with:{type:"text"}})`,
    ]);
  });

  test("transpiler preserves 'import defer' in output", async () => {
    const out = new Bun.Transpiler({ loader: "js" }).transformSync(`import defer * as ns from "./x";\nns.a;\n`);
    expect(out).toContain("import defer");
    expect(out).toContain("* as ns");
  });

  describe("syntax errors", () => {
    test("import defer { x } from '...' is a syntax error", async () => {
      const { exitCode, stderr } = await run({
        "main.js": `import defer { x } from "./dep.js";`,
        "dep.js": `export const x = 1;`,
      });
      expect(exitCode).not.toBe(0);
      expect(stderr.toLowerCase()).toContain("error");
    });

    test("import defer x from '...' is a syntax error", async () => {
      const { exitCode, stderr } = await run({
        "main.js": `import defer x from "./dep.js";`,
        "dep.js": `export default 1;`,
      });
      expect(exitCode).not.toBe(0);
      expect(stderr.toLowerCase()).toContain("error");
    });

    test("'defer' with an escape sequence is not the phase keyword", async () => {
      // `import def\u0065r *` must not be treated as `import defer *`; since
      // `import <DefaultBinding> *` is not valid grammar either, it is a
      // syntax error.
      const { exitCode, stderr } = await run({
        "main.js": `import def\\u0065r * as ns from "./dep.js"; console.log(ns);`,
        "dep.js": `export const x = 1;`,
      });
      expect(exitCode).not.toBe(0);
      expect(stderr.toLowerCase()).toContain("error");
    });

    test("import defer inside a TypeScript namespace is a syntax error", async () => {
      // ESM import declarations are only valid at module scope; a TypeScript
      // `namespace` block only permits `import x = ...`.
      const { exitCode, stderr } = await run(
        {
          "main.ts": `namespace X { import defer * as ns from "./dep.js"; }`,
          "dep.js": `export const x = 1;`,
        },
        "main.ts",
      );
      expect(exitCode).not.toBe(0);
      expect(stderr.toLowerCase()).toContain("error");
    });

    test("'export import defer * as ns' is a syntax error", async () => {
      // `export import` in TypeScript is the import-equals form
      // (`export import X = ...`); `export import defer * as` matches no
      // grammar production in either language.
      const { exitCode, stderr } = await run(
        {
          "main.ts": `export import defer * as ns from "./dep.js"; console.log(ns);`,
          "dep.js": `export const x = 1;`,
        },
        "main.ts",
      );
      expect(exitCode).not.toBe(0);
      expect(stderr.toLowerCase()).toContain("error");
    });
  });
});

describe.concurrent("import.defer()", () => {
  test("resolves to a deferred namespace and runs the module on the first read of an export", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        const ns = await import.defer("./dep.js");
        console.log(Object.prototype.toString.call(ns));
        console.log("before access");
        console.log("value:", ns.value);
        console.log("same:", (await import.defer("./dep.js")) === ns);
      `,
      "dep.js": `
        console.log("dep evaluated");
        export const value = 42;
      `,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "[object Deferred Module]",
      "before access",
      "dep evaluated",
      "value: 42",
      "same: true",
    ]);
    expect(exitCode).toBe(0);
  });

  test("transpiler preserves 'import.defer()' in output", () => {
    const out = new Bun.Transpiler({ loader: "js" }).transformSync(`const ns = await import.defer("./x");\n`);
    expect(out).toBe(`const ns = await import.defer("./x");\n`);
  });
});

describe.concurrent("import source", () => {
  test("binds the WebAssembly.Module of the file", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source mod from "./add.wasm";
        console.log("module:", mod instanceof WebAssembly.Module);
        console.log("add:", new WebAssembly.Instance(mod).exports.add(2, 3));
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["module: true", "add: 5"]);
    expect(exitCode).toBe(0);
  });

  test("import.source() resolves to the object that the static form binds", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source mod from "./add.wasm";
        import { fromOtherModule, load } from "./other.js";
        const first = await import.source("./add.wasm");
        const computed = await import.source("./add" + ".wasm");
        const several = await Promise.all([import.source("./add.wasm"), import.source("./add.wasm"), load()]);
        console.log("same:", [fromOtherModule, first, computed, ...several].map(other => other === mod).join());
      `,
      "other.js": `
        import source fromOtherModule from "./add.wasm";
        export { fromOtherModule };
        export const load = () => import.source("./add.wasm");
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["same: true,true,true,true,true,true"]);
    expect(exitCode).toBe(0);
  });

  // At the evaluation phase Bun loads a .wasm file as a file: the default export is its path.
  test.each([
    ["source phase first", `import source mod from "./add.wasm";\nimport file from "./add.wasm";`],
    ["evaluation phase first", `import file from "./add.wasm";\nimport source mod from "./add.wasm";`],
    [
      "import.source() first",
      `const mod = await import.source("./add.wasm");\nconst { default: file } = await import("./add.wasm");`,
    ],
    [
      "import() first",
      `const { default: file } = await import("./add.wasm");\nconst mod = await import.source("./add.wasm");`,
    ],
  ])("an evaluation phase import of the same file is still its path (%s)", async (_, imports) => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import path from "node:path";
        ${imports}
        console.log("file:", file === path.join(import.meta.dir, "add.wasm"));
        console.log("module:", mod instanceof WebAssembly.Module);
        console.log("again:", (await import("./add.wasm")).default === file, (await import.source("./add.wasm")) === mod);
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["file: true", "module: true", "again: true true"]);
    expect(exitCode).toBe(0);
  });

  test("import.source() of a module that is not WebAssembly rejects and does not evaluate it", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        for (const specifier of ["./dep.js", "./dep.cjs", "./data.json", "node:fs", "bun", "bun:sqlite"]) {
          const error = await import.source(specifier).catch(error => error);
          // As in Node.js, a file is named by its URL.
          const message = error.message.replace(new URL("./", import.meta.url).href, "file://<dir>/");
          console.log(specifier, "->", error instanceof SyntaxError, error.code, message);
        }
        console.log("evaluated:", globalThis.esm ?? 0, globalThis.cjs ?? 0);
        await import("./dep.js");
        await import("./dep.js");
        require("./dep.cjs");
        await import("./dep.cjs");
        console.log("evaluated:", globalThis.esm, globalThis.cjs);
      `,
      "dep.js": `globalThis.esm = (globalThis.esm ?? 0) + 1;`,
      "dep.cjs": `globalThis.cjs = (globalThis.cjs ?? 0) + 1;`,
      "data.json": `{}`,
    });
    const message = (key: string) => `Source phase import object is not defined for module '${key}'`;
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      `./dep.js -> true ERR_SOURCE_PHASE_NOT_DEFINED ${message("file://<dir>/dep.js")}`,
      `./dep.cjs -> true ERR_SOURCE_PHASE_NOT_DEFINED ${message("file://<dir>/dep.cjs")}`,
      `./data.json -> true ERR_SOURCE_PHASE_NOT_DEFINED ${message("file://<dir>/data.json")}`,
      `node:fs -> true ERR_SOURCE_PHASE_NOT_DEFINED ${message("node:fs")}`,
      `bun -> true ERR_SOURCE_PHASE_NOT_DEFINED ${message("bun")}`,
      `bun:sqlite -> true ERR_SOURCE_PHASE_NOT_DEFINED ${message("bun:sqlite")}`,
      "evaluated: 0 0",
      "evaluated: 1 1",
    ]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ["./dep.js", /for module 'file:\/\/\S*\/dep\.js'/],
    ["./dep.cjs", /for module 'file:\/\/\S*\/dep\.cjs'/],
    ["./data.json", /for module 'file:\/\/\S*\/data\.json'/],
    ["node:fs", /for module 'node:fs'/],
    ["bun", /for module 'bun'/],
    ["bun:sqlite", /for module 'bun:sqlite'/],
  ])("a static source import of %j fails before any module of the graph runs", async (specifier, module) => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        console.log("main evaluated");
        import "./sibling.js";
        import source mod from ${JSON.stringify(specifier)};
      `,
      "sibling.js": `console.log("sibling evaluated");`,
      "dep.js": `console.log("dep evaluated");`,
      "dep.cjs": `console.log("dep evaluated");`,
      "data.json": `{}`,
    });
    expect(stderr).toContain("SyntaxError: Source phase import object is not defined for module '");
    expect(stderr).toMatch(module);
    expect(stderr).toContain('code: "ERR_SOURCE_PHASE_NOT_DEFINED"');
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });

  // A module without a module source is not made for a source import, so nothing of it stays for the next request.
  describe.each([
    ["import.source()", `import.source("./dep.cjs")`],
    ["a static source import", `import("./source.mjs")`],
  ])("after %s of a CommonJS module has failed", (_, sourceImport) => {
    test.each([
      ["import()", `(await import("./dep.cjs")).default`],
      ["a static import", `(await import("./static.mjs")).default`],
      ["require()", `require("./dep.cjs")`],
    ])("%s runs the module once and gives its exports", async (_, next) => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          const failed = await ${sourceImport}.then(() => "resolved", error => error.name + " " + error.code);
          console.log("source:", failed, "ran:", globalThis.ran ?? 0);
          console.log("next:", JSON.stringify(${next}), "ran:", globalThis.ran);
          const ns = await import("./dep.cjs");
          console.log("then:", JSON.stringify(ns.default), Object.keys(ns).join(), JSON.stringify(require("./dep.cjs")));
          console.log("ran:", globalThis.ran);
        `,
        "source.mjs": `import source mod from "./dep.cjs";`,
        "static.mjs": `export { default } from "./dep.cjs";`,
        "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual([
        "source: SyntaxError ERR_SOURCE_PHASE_NOT_DEFINED ran: 0",
        'next: {"a":1} ran: 1',
        'then: {"a":1} a,default {"a":1}',
        "ran: 1",
      ]);
      expect(exitCode).toBe(0);
    });
  });

  test("every source import of a CommonJS module fails with an error of its own", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        const errors = [];
        for (const attempt of [
          () => import.source("./dep.cjs"),
          () => import("./first.mjs"),
          () => import("./second.mjs"),
          () => import.source("./dep.cjs"),
        ]) {
          errors.push(await attempt().then(() => null, error => error));
        }
        for (const error of errors) console.log(error.name, error.code);
        console.log("distinct:", new Set(errors).size, "ran:", globalThis.ran ?? 0);
      `,
      "first.mjs": `import source mod from "./dep.cjs";`,
      "second.mjs": `import source mod from "./dep.cjs";`,
      "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      ...Array(4).fill("SyntaxError ERR_SOURCE_PHASE_NOT_DEFINED"),
      "distinct: 4 ran: 0",
    ]);
    expect(exitCode).toBe(0);
  });

  test("a module can be evicted and required again after its source import has failed", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        for (const name of ["dep.cjs", "data.json"]) {
          const file = require.resolve("./" + name);
          const failed = await import.source(file).then(() => "resolved", error => error.code);
          delete require.cache[file];
          Bun.gc(true);
          console.log(name, failed, JSON.stringify(require(file)), JSON.stringify((await import(file)).default));
        }
        console.log("ran:", globalThis.ran);
      `,
      "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
      "data.json": `{ "b": 2 }`,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      'dep.cjs ERR_SOURCE_PHASE_NOT_DEFINED {"a":1} {"a":1}',
      'data.json ERR_SOURCE_PHASE_NOT_DEFINED {"b":2} {"b":2}',
      "ran: 1",
    ]);
    expect(exitCode).toBe(0);
  });

  test("a graph that fails to load after a failed source import does not leave the module without exports", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        const file = require.resolve("./dep.cjs");
        console.log("source:", await import.source(file).then(() => "resolved", error => error.code));
        console.log("graph:", await import("./graph.mjs").then(() => "resolved", error => error.name));
        delete require.cache[file];
        const ns = await import(file);
        console.log("import():", JSON.stringify(ns.default), Object.keys(ns).join(), "ran:", globalThis.ran > 0);
      `,
      "graph.mjs": `
        import "./dep.cjs";
        import "./missing.mjs";
      `,
      "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "source: ERR_SOURCE_PHASE_NOT_DEFINED",
      "graph: ResolveMessage",
      'import(): {"a":1} a,default ran: true',
    ]);
    expect(exitCode).toBe(0);
  });

  test("a graph that evicts a module while it loads finds no record that a failed source import left", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        console.log("source:", await import.source("./data.json").then(() => "resolved", error => error.code));
        console.log("graph:", await import("./graph.mjs").then(ns => JSON.stringify(ns.default), error => error.code));
        console.log("data:", JSON.stringify((await import("./data.json")).default));
      `,
      "graph.mjs": `
        import source mod from "./data.json";
        import data from "./data.json";
        import "./evict.cjs";
        export default data;
      `,
      "evict.cjs": `
        delete require.cache[require.resolve("./data.json")];
        Bun.gc(true);
        let garbage = [];
        for (let i = 0; i < 100000; i++) garbage.push({ i, text: "x" + i });
        garbage = null;
        Bun.gc(true);
      `,
      "data.json": `{ "b": 2 }`,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "source: ERR_SOURCE_PHASE_NOT_DEFINED",
      "graph: ERR_SOURCE_PHASE_NOT_DEFINED",
      'data: {"b":2}',
    ]);
    expect(exitCode).toBe(0);
  });

  test("mock.module() replaces a module after its source import has failed", async () => {
    const { stderr, exitCode } = await run(
      {
        "mock.test.js": `
          import { expect, mock, test } from "bun:test";
          import path from "node:path";
          test.each(["dep.cjs", "data.json"])("the mock of %s is what import() and require() give", async name => {
            const file = path.join(import.meta.dir, name);
            const error = await import.source(file).catch(error => error);
            expect(error.code).toBe("ERR_SOURCE_PHASE_NOT_DEFINED");
            mock.module(file, () => ({ default: "mocked" }));
            const ns = await import(file);
            expect({ keys: Object.keys(ns), default: ns.default }).toEqual({ keys: ["default"], default: "mocked" });
            expect(require(file).default).toBe("mocked");
            expect(globalThis.ran).toBeUndefined();
          });
          test("the mock of a builtin module is what import() gives", async () => {
            const error = await import.source("node:os").catch(error => error);
            expect(error.code).toBe("ERR_SOURCE_PHASE_NOT_DEFINED");
            mock.module("node:os", () => ({ default: "mocked", platform: () => "mocked platform" }));
            expect((await import("node:os")).platform()).toBe("mocked platform");
          });
        `,
        "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
        "data.json": `{ "b": 2 }`,
      },
      "mock.test.js",
      ["test"],
    );
    expect(stderr).toContain(" 3 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  test.each([
    ["source phase first", `import source mod from "./dep.cjs";\nimport dep from "./dep.cjs";`],
    ["evaluation phase first", `import dep from "./dep.cjs";\nimport source mod from "./dep.cjs";`],
  ])("a CommonJS module imported at both phases by one module runs once (%s)", async (_, imports) => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        const failed = await import("./both.mjs").then(() => "resolved", error => error.name + " " + error.code);
        console.log("both:", failed, "ran:", globalThis.ran);
        const ns = await import("./dep.cjs");
        console.log("import():", JSON.stringify(ns.default), Object.keys(ns).join(), "ran:", globalThis.ran);
      `,
      "both.mjs": `${imports}\nconsole.log("both evaluated", mod, dep);`,
      "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "both: SyntaxError ERR_SOURCE_PHASE_NOT_DEFINED ran: 1",
      'import(): {"a":1} a,default ran: 1',
    ]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ["import.source() first", `[import.source(file), import(file)]`, ["rejected", "fulfilled"]],
    ["import() first", `[import(file), import.source(file)]`, ["fulfilled", "rejected"]],
  ])("import.source() and import() of a CommonJS module at once run it once (%s)", async (_, requests, statuses) => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        const file = "./dep.cjs";
        for (const { status, reason, value } of await Promise.allSettled(${requests})) {
          if (status === "rejected") console.log(status, reason.name, reason.code);
          else console.log(status, JSON.stringify(value.default), Object.keys(value).join());
        }
        console.log("ran:", globalThis.ran);
      `,
      "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
    });
    const lines: Record<string, string> = {
      rejected: "rejected SyntaxError ERR_SOURCE_PHASE_NOT_DEFINED",
      fulfilled: 'fulfilled {"a":1} a,default',
    };
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([...statuses.map(status => lines[status]), "ran: 1"]);
    expect(exitCode).toBe(0);
  });

  test("require() of an ES module fails on a source import of a CommonJS module that an outer require() has fetched", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.cjs": `
          let failed;
          try {
            require("./graph.mjs");
            failed = "resolved";
          } catch (error) {
            failed = error.code;
          }
          console.log("graph:", failed, "required:", globalThis.required, "ran:", globalThis.ran ?? 0);
          console.log("then:", JSON.stringify(require("./dep.cjs")), "ran:", globalThis.ran);
        `,
        // trigger.cjs runs when the load of graph.mjs has fetched dep.cjs and has not made a module of it yet.
        "graph.mjs": `
          import "./trigger.cjs";
          import source mod from "./dep.cjs";
        `,
        "trigger.cjs": `
          try {
            require("./inner.mjs");
            globalThis.required = "resolved";
          } catch (error) {
            globalThis.required = error.code;
          }
        `,
        "inner.mjs": `import source mod from "./dep.cjs";`,
        "dep.cjs": `globalThis.ran = (globalThis.ran ?? 0) + 1;\nmodule.exports = { a: 1 };`,
      },
      "main.cjs",
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "graph: ERR_SOURCE_PHASE_NOT_DEFINED required: ERR_SOURCE_PHASE_NOT_DEFINED ran: 0",
      'then: {"a":1} ran: 1',
    ]);
    expect(exitCode).toBe(0);
  });

  test("a file with invalid bytes rejects with WebAssembly.CompileError on every attempt", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import path from "node:path";
        const file = path.join(import.meta.dir, "invalid.wasm");
        for (let attempt = 0; attempt < 2; attempt++) {
          const error = await import.source("./invalid.wasm").catch(error => error);
          // As in Node.js, the message starts with the path of the file.
          const namesFile = error.message.startsWith(file + ": WebAssembly.Module doesn't parse");
          console.log("rejected:", error instanceof WebAssembly.CompileError, namesFile);
        }
        console.log("file:", (await import("./invalid.wasm")).default === file);
      `,
      "invalid.wasm": INVALID_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["rejected: true true", "rejected: true true", "file: true"]);
    expect(exitCode).toBe(0);
  });

  test("a CompileError of a static source import names the file", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        console.log("main evaluated");
        import source mod from "./invalid.wasm?query";
      `,
      "invalid.wasm": INVALID_WASM,
    });
    expect(stderr).toMatch(/CompileError: .*invalid\.wasm: WebAssembly\.Module doesn't parse/);
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });

  test("a module with a builtin import of the wrong type rejects with a CompileError that names the file", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import path from "node:path";
        const error = await import.source("./builtin.wasm").catch(error => error);
        console.log(error instanceof WebAssembly.CompileError, error.message.replace(import.meta.dir + path.sep, "<dir>/"));
      `,
      // (module (import "wasm:js-string" "length" (func)))
      "builtin.wasm": Buffer.from([
        ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
        ...[0x01, 0x04, 0x01, 0x60, 0x00, 0x00],
        ...[0x02, 0x19, 0x01, 0x0e, ...Buffer.from("wasm:js-string"), 0x06, ...Buffer.from("length"), 0x00, 0x00],
      ]),
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "true <dir>/builtin.wasm: builtin import wasm:js-string:length has an unexpected signature",
    ]);
    expect(exitCode).toBe(0);
  });

  // As in Node.js, the module loader refuses names that are reserved for it. The constructor takes them.
  test("a module with a reserved import or export name rejects with WebAssembly.LinkError", async () => {
    const section = (id: number, ...content: number[]) => [id, content.length, ...content];
    const name = (text: string) => [text.length, ...Buffer.from(text)];
    const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    // (type (func (result i32)))
    const type = section(0x01, 0x01, 0x60, 0x00, 0x01, 0x7f);
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import fs from "node:fs";
        import path from "node:path";
        for (const name of ["export.wasm", "import-module.wasm", "import-name.wasm", "string-constant.wasm"]) {
          const constructed = new WebAssembly.Module(fs.readFileSync(path.join(import.meta.dir, name)));
          const outcome = await import.source("./" + name).then(
            mod => "resolved " + (mod instanceof WebAssembly.Module),
            error => (error instanceof WebAssembly.LinkError) + " " + error.message,
          );
          console.log(name, "->", outcome, "| constructor:", constructed instanceof WebAssembly.Module);
        }
      `,
      // (module (func (export "wasm:invalid") (result i32) i32.const 42))
      "export.wasm": Buffer.from([
        ...header,
        ...type,
        ...section(0x03, 0x01, 0x00),
        ...section(0x07, 0x01, ...name("wasm:invalid"), 0x00, 0x00),
        ...section(0x0a, 0x01, 0x04, 0x00, 0x41, 0x2a, 0x0b),
      ]),
      // (module (import "wasm-js:invalid" "test" (func (result i32))))
      "import-module.wasm": Buffer.from([
        ...header,
        ...type,
        ...section(0x02, 0x01, ...name("wasm-js:invalid"), ...name("test"), 0x00, 0x00),
      ]),
      // (module (import "test" "wasm:invalid" (func (result i32))))
      "import-name.wasm": Buffer.from([
        ...header,
        ...type,
        ...section(0x02, 0x01, ...name("test"), ...name("wasm:invalid"), 0x00, 0x00),
      ]),
      // (module (import "wasm:js/string-constants" "wasm:hello" (global externref)))
      // The compile options of the module loader give the global its name as a string, so the name is not reserved.
      "string-constant.wasm": Buffer.from([
        ...header,
        ...section(0x02, 0x01, ...name("wasm:js/string-constants"), ...name("wasm:hello"), 0x03, 0x6f, 0x00),
      ]),
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "export.wasm -> true Export name 'wasm:invalid' is reserved | constructor: true",
      "import-module.wasm -> true Import module 'wasm-js:invalid' is reserved | constructor: true",
      "import-name.wasm -> true Import name 'wasm:invalid' is reserved | constructor: true",
      "string-constant.wasm -> resolved true | constructor: true",
    ]);
    expect(exitCode).toBe(0);
  });

  test("a file that is removed before the first source phase read rejects until it is back", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import fs from "node:fs";
        import path from "node:path";
        const file = path.join(import.meta.dir, "add.wasm");
        // The evaluation phase import resolves the file and does not read it.
        console.log("file:", (await import("./add.wasm")).default === file);
        fs.renameSync(file, file + ".moved");
        for (let attempt = 0; attempt < 2; attempt++) {
          const error = await import.source("./add.wasm").catch(error => error);
          console.log("rejected:", error.code);
        }
        fs.renameSync(file + ".moved", file);
        const mod = await import.source("./add.wasm");
        console.log("add:", new WebAssembly.Instance(mod).exports.add(2, 3));
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "file: true",
      "rejected: ENOENT",
      "rejected: ENOENT",
      "add: 5",
    ]);
    expect(exitCode).toBe(0);
  });

  test("does not load what the WebAssembly module imports and does not instantiate it", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source mod from "./importing.wasm";
        console.log("imports:", JSON.stringify(WebAssembly.Module.imports(mod)));
        console.log("same:", (await import.source("./importing.wasm")) === mod);
        // The start function of the module traps.
        try {
          new WebAssembly.Instance(mod, { "./does-not-exist.js": { f() {} } });
        } catch (error) {
          console.log("start function traps:", error instanceof WebAssembly.RuntimeError);
        }
      `,
      "importing.wasm": IMPORTING_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      'imports: [{"module":"./does-not-exist.js","name":"f","kind":"function"}]',
      "same: true",
      "start function traps: true",
    ]);
    expect(exitCode).toBe(0);
  });

  test("a query string makes another module of the same file", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source plain from "./add.wasm";
        import source query from "./add.wasm?x";
        console.log("modules:", plain instanceof WebAssembly.Module, query instanceof WebAssembly.Module);
        console.log("distinct:", plain !== query);
        console.log("same:", (await import.source("./add.wasm")) === plain, (await import.source("./add.wasm?x")) === query);
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["modules: true true", "distinct: true", "same: true true"]);
    expect(exitCode).toBe(0);
  });

  describe("a data: URL", () => {
    const url = "data:application/wasm;base64," + ADD_WASM.toString("base64");
    // At the relative path that the URL spells: the same module with i32.sub for i32.add. A file name has no ":" on Windows.
    const fileAtUrl: DirectoryTree =
      process.platform === "win32" ? {} : { [url]: Buffer.from(ADD_WASM.map(byte => (byte === 0x6a ? 0x6b : byte))) };

    test.each([
      ["import source", `import source mod from ${JSON.stringify(url)};`],
      ["import.source()", `const mod = await import.source(${JSON.stringify(url)});`],
    ])("%s gives the WebAssembly.Module of the bytes in the URL", async (_, statement) => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          ${statement}
          const url = ${JSON.stringify(url)};
          console.log("module:", mod instanceof WebAssembly.Module);
          console.log("add:", new WebAssembly.Instance(mod).exports.add(5, 3));
          console.log("same:", (await import.source(url)) === mod, (await import.source(url)) === mod);
          console.log("url:", (await import(url)).default === url);
        `,
        ...fileAtUrl,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["module: true", "add: 8", "same: true true", "url: true"]);
      expect(exitCode).toBe(0);
    });

    test("with invalid bytes rejects with WebAssembly.CompileError on every attempt", async () => {
      const invalid = "data:application/wasm;base64," + INVALID_WASM.toString("base64");
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          const url = ${JSON.stringify(invalid)};
          for (let attempt = 0; attempt < 2; attempt++) {
            const error = await import.source(url).catch(error => error);
            console.log("rejected:", error instanceof WebAssembly.CompileError);
          }
          console.log("url:", (await import(url)).default === url);
        `,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["rejected: true", "rejected: true", "url: true"]);
      expect(exitCode).toBe(0);
    });

    test("of a ?inline import has the WebAssembly.Module of the file", async () => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          import url from "./add.wasm?inline";
          const mod = await import.source(url);
          console.log("url:", url.startsWith("data:application/wasm"));
          console.log("add:", new WebAssembly.Instance(mod).exports.add(5, 3));
        `,
        "add.wasm": ADD_WASM,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["url: true", "add: 8"]);
      expect(exitCode).toBe(0);
    });
  });

  test("a module whose contents are not the bytes that its key names has no module source", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import fs from "node:fs";
        const bytes = fs.readFileSync(new URL("./add.wasm", import.meta.url));
        const blob = URL.createObjectURL(new Blob([bytes], { type: "application/wasm" }));
        for (const specifier of [blob, "./add.wasm?url", "./add.wasm?raw", "./add.wasm?inline", "./add.wasm?init"]) {
          const error = await import.source(specifier).catch(error => error);
          console.log(specifier === blob ? "blob:" : specifier, "->", error instanceof SyntaxError, error.code);
        }
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "blob: -> true ERR_SOURCE_PHASE_NOT_DEFINED",
      "./add.wasm?url -> true ERR_SOURCE_PHASE_NOT_DEFINED",
      "./add.wasm?raw -> true ERR_SOURCE_PHASE_NOT_DEFINED",
      "./add.wasm?inline -> true ERR_SOURCE_PHASE_NOT_DEFINED",
      "./add.wasm?init -> true ERR_SOURCE_PHASE_NOT_DEFINED",
    ]);
    expect(exitCode).toBe(0);
  });

  test("a re-exported source binding is the same object through every kind of import", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source mod from "./add.wasm";
        import { mod as named } from "./reexport.js";
        import { mod as viaStar } from "./star.js";
        import * as ns from "./reexport.js";
        import defer * as deferred from "./reexport.js";
        console.log("same:", [named, viaStar, ns.mod, deferred.mod].map(other => other === mod).join());
      `,
      "reexport.js": `
        import source mod from "./add.wasm";
        export { mod };
      `,
      "star.js": `export * from "./reexport.js";`,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["same: true,true,true,true"]);
    expect(exitCode).toBe(0);
  });

  test("a source binding is immutable", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source mod from "./add.wasm";
        import { mod as reexported } from "./reexport.js";
        try {
          mod = 1;
        } catch (error) {
          console.log("own:", error instanceof TypeError);
        }
        try {
          reexported = 1;
        } catch (error) {
          console.log("re-exported:", error instanceof TypeError);
        }
        console.log("module:", mod === reexported, mod instanceof WebAssembly.Module);
      `,
      "reexport.js": `
        import source mod from "./add.wasm";
        export { mod };
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["own: true", "re-exported: true", "module: true true"]);
    expect(exitCode).toBe(0);
  });

  test("a source binding is set before any module of a cycle runs", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import source mod from "./add.wasm";
        import { seen } from "./cycle.js";
        export { mod };
        console.log("seen:", seen);
      `,
      // This module runs first.
      "cycle.js": `
        import { mod } from "./main.js";
        export const seen = mod instanceof WebAssembly.Module;
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["seen: true"]);
    expect(exitCode).toBe(0);
  });

  test("WebAssembly.Module inherits from %AbstractModuleSource%", () => {
    const AbstractModuleSource = Object.getPrototypeOf(WebAssembly.Module);
    expect(AbstractModuleSource.name).toBe("AbstractModuleSource");
    expect(() => AbstractModuleSource()).toThrow(TypeError);
    expect(() => new AbstractModuleSource()).toThrow(TypeError);
    expect(Object.getPrototypeOf(WebAssembly.Module.prototype)).toBe(AbstractModuleSource.prototype);
    const toStringTag = Object.getOwnPropertyDescriptor(AbstractModuleSource.prototype, Symbol.toStringTag)!.get!;
    expect(toStringTag.call(new WebAssembly.Module(ADD_WASM))).toBe("WebAssembly.Module");
    expect(toStringTag.call({})).toBeUndefined();
    expect("AbstractModuleSource" in globalThis).toBe(false);
  });

  test("require() of an ES module that has a source import", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.cjs": `
          const { mod, sum } = require("./esm.mjs");
          console.log("module:", mod instanceof WebAssembly.Module);
          console.log("sum:", sum);
        `,
        "esm.mjs": `
          import source mod from "./add.wasm";
          export const sum = new WebAssembly.Instance(mod).exports.add(2, 3);
          export { mod };
        `,
        "add.wasm": ADD_WASM,
      },
      "main.cjs",
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["module: true", "sum: 5"]);
    expect(exitCode).toBe(0);
  });

  test("a source import works after require() of the file, and require() keeps its cached result", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.cjs": `
          const path = require("node:path");
          const file = require("./add.wasm");
          console.log("before:", file === path.join(__dirname, "add.wasm"));
          console.log("module:", require("./esm.mjs").mod instanceof WebAssembly.Module);
          console.log("after:", require("./add.wasm") === file);
        `,
        "esm.mjs": `
          import source mod from "./add.wasm";
          export { mod };
        `,
        "add.wasm": ADD_WASM,
      },
      "main.cjs",
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(["before: true", "module: true", "after: true"]);
    expect(exitCode).toBe(0);
  });

  // require() of a file loader module gives the namespace once an import of the file has run.
  test.each([
    ["a source import in an ES module", `require("./esm.mjs").mod`],
    ["import.source()", `await import.source("./add.wasm")`],
  ])("the first require() of the file after %s gives its namespace", async (_, sourceImport) => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.cjs": `
          const path = require("node:path");
          (async () => {
            const mod = ${sourceImport};
            console.log("module:", mod instanceof WebAssembly.Module);
            const required = require("./add.wasm");
            console.log("namespace:", Object.prototype.toString.call(required), Object.keys(required).join(), required.__esModule);
            console.log("default:", required.default === path.join(__dirname, "add.wasm"));
            console.log("again:", require("./add.wasm") === required);
          })();
        `,
        "esm.mjs": `
          import source mod from "./add.wasm";
          export { mod };
        `,
        "add.wasm": ADD_WASM,
      },
      "main.cjs",
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "module: true",
      "namespace: [object Module] __esModule,default true",
      "default: true",
      "again: true",
    ]);
    expect(exitCode).toBe(0);
  });

  test("works in a Worker", async () => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        const worker = new Worker(new URL("./worker.js", import.meta.url).href);
        const { promise, resolve, reject } = Promise.withResolvers();
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(new Error(event.message));
        console.log(JSON.stringify(await promise));
        worker.terminate();
      `,
      "worker.js": `
        import source mod from "./add.wasm";
        postMessage({
          module: mod instanceof WebAssembly.Module,
          same: (await import.source("./add.wasm")) === mod,
          add: new WebAssembly.Instance(mod).exports.add(20, 22),
        });
      `,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({ module: true, same: true, add: 42 });
    expect(exitCode).toBe(0);
  });

  test("a module that mock.module() replaces has no module source", async () => {
    const { stderr, exitCode } = await run(
      {
        "mock.test.js": `
          import { expect, mock, test } from "bun:test";
          import path from "node:path";
          test("the mock is what import() gives", async () => {
            const file = path.join(import.meta.dir, "add.wasm");
            mock.module(file, () => ({ default: "mocked" }));
            const error = await import.source(file).catch(error => error);
            expect(error.code).toBe("ERR_SOURCE_PHASE_NOT_DEFINED");
            expect((await import(file)).default).toBe("mocked");
          });
        `,
        "add.wasm": ADD_WASM,
      },
      "mock.test.js",
      ["test"],
    );
    expect(stderr).toContain(" 1 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  describe("in TypeScript", () => {
    test("works in .ts files", async () => {
      const { stdout, stderr, exitCode } = await run(
        {
          "main.ts": `
            import source mod from "./add.wasm";
            const add = new WebAssembly.Instance(mod).exports.add as (a: number, b: number) => number;
            console.log("add:", add(40, 2));
            const dynamic: WebAssembly.Module = await import.source("./add.wasm");
            console.log("same:", dynamic === mod);
          `,
          "add.wasm": ADD_WASM,
        },
        "main.ts",
      );
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["add: 42", "same: true"]);
      expect(exitCode).toBe(0);
    });

    test("an unused source import is removed from a .ts file and kept in a .js file", async () => {
      const code = `
        import source mod from "./missing.wasm";
        console.log("main evaluated");
      `;
      const [ts, js] = await Promise.all([run({ "main.ts": code }, "main.ts"), run({ "main.js": code })]);
      expect(ts).toEqual({ stdout: "main evaluated\n", stderr: "", exitCode: 0 });
      expect(js).toEqual({
        stdout: "",
        stderr: expect.stringContaining("Cannot find module './missing.wasm'"),
        exitCode: 1,
      });
    });
  });

  describe("'source' remains a valid identifier", () => {
    // These were imports before source phase imports too: the binding is named "source".
    test("as the name of a default, named or namespace import", async () => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          import { source as viaDefault } from "./default.js";
          import { source as viaDefaultAndNamed, a } from "./default-and-named.js";
          import { source as viaNamed } from "./named.js";
          import { source as viaNamespace } from "./namespace.js";
          console.log(viaDefault, viaDefaultAndNamed, a, viaNamed, viaNamespace.a);
        `,
        "default.js": `import source from "./dep.js"; export { source };`,
        "default-and-named.js": `import source, { a } from "./dep.js"; export { source, a };`,
        "named.js": `import { source } from "./dep.js"; export { source };`,
        "namespace.js": `import * as source from "./dep.js"; export { source };`,
        "dep.js": `
          export default "D";
          export const a = "A";
          export const source = "S";
        `,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["D D A S A"]);
      expect(exitCode).toBe(0);
    });

    test("as the binding of a source import, and so does 'from'", async () => {
      const { stdout, stderr, exitCode } = await run({
        "main.js": `
          import { source } from "./source.js";
          import { from } from "./from.js";
          console.log("same:", source instanceof WebAssembly.Module, source === from);
        `,
        "source.js": `import source source from "./add.wasm"; export { source };`,
        "from.js": `import source from from "./add.wasm"; export { from };`,
        "add.wasm": ADD_WASM,
      });
      expect(stderr).toBe("");
      expect(stdout.split("\n").filter(Boolean)).toEqual(["same: true true"]);
      expect(exitCode).toBe(0);
    });
  });

  test.each(["main.js", "main.cjs"])("import.source() and import.defer() do not make %s an ES module", async entry => {
    const { stdout, stderr, exitCode } = await run(
      {
        // An octal literal is a syntax error in a module.
        [entry]: `
            console.log("sloppy:", 010, this === module.exports, typeof require);
            import.source("./add.wasm").then(async mod => {
              console.log("source:", mod instanceof WebAssembly.Module);
              const ns = await import.defer("./dep.js");
              console.log("defer:", Object.prototype.toString.call(ns));
            });
          `,
        "dep.js": `export const value = 1;`,
        "add.wasm": ADD_WASM,
      },
      entry,
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "sloppy: 8 true function",
      "source: true",
      "defer: [object Deferred Module]",
    ]);
    expect(exitCode).toBe(0);
  });

  test("syntax errors", async () => {
    const accepted = [
      ["js", `import source x from "./add.wasm";`],
      ["ts", `import source x from "./add.wasm"; export const y: unknown = x;`],
    ];
    const rejected = [
      ["js", `import source { a } from "./dep.js";`],
      ["js", `import source * as ns from "./dep.js";`],
      ["js", `import source x, { a } from "./dep.js";`],
      ["js", `import source x;`],
      // An escaped keyword is a name, so this is a default import followed by a name.
      ["js", `import sourc\\u0065 x from "./add.wasm";`],
      ["js", `import.source();`],
      ["js", `new import.source("./dep.js");`],
      ["js", `import.sources("./dep.js");`],
      ["js", `export import source x from "./dep.js";`],
      ["ts", `namespace X { import source x from "./dep.js"; }`],
      ["ts", `export import source x from "./dep.js";`],
    ];
    const cases = [...accepted, ...rejected].map(([extension, code], index) => ({
      file: `case-${index}.${extension}`,
      code,
    }));
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        import cases from "./cases.json";
        // Bun rejects an import of a file that it cannot parse with a BuildMessage, or with an AggregateError of several.
        const isSyntaxError = error => error.name === "BuildMessage" || error.name === "AggregateError";
        for (const { file, code } of cases) {
          const outcome = await import("./" + file).then(
            () => "ok",
            error => (isSyntaxError(error) ? "syntax error" : String(error)),
          );
          console.log(code, "=>", outcome);
        }
      `,
      "cases.json": JSON.stringify(cases),
      ...Object.fromEntries(cases.map(({ file, code }) => [file, code])),
      "dep.js": `export default 1; export const a = 2;`,
      "add.wasm": ADD_WASM,
    });
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      ...accepted.map(([, code]) => `${code} => ok`),
      ...rejected.map(([, code]) => `${code} => syntax error`),
    ]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ["a macro", `import source x from "./macro.ts" with { type: "macro" };`],
    ["a macro: specifier", `import source x from "macro:./macro.ts";`],
    ["a specifier that bunfig.toml remaps to a macro", `import source x from "remapped";`],
    ["bun:bundle", `import source x from "bun:bundle";`],
  ])("%s cannot be imported at the source phase", async (_, statement) => {
    const { stdout, stderr, exitCode } = await run({
      "main.js": `
        ${statement}
        console.log("main evaluated");
      `,
      "macro.ts": `export default () => 1;`,
      "bunfig.toml": `[macros]\n"remapped" = { "default" = "./macro.ts" }\n`,
      "node_modules/remapped/package.json": `{ "name": "remapped", "main": "index.js" }`,
      "node_modules/remapped/index.js": `module.exports.default = 1;`,
    });
    expect(stderr).toContain('cannot be imported with "import source"');
    expect(stdout).toBe("");
    expect(exitCode).toBe(1);
  });

  test("with BUN_JSC_useWasm=0 a .wasm file has no module source and an evaluation phase import is still its path", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.js": `
          import path from "node:path";
          console.log("WebAssembly:", typeof WebAssembly);
          const dynamic = await import.source("./add.wasm").catch(error => error);
          console.log("import.source():", dynamic instanceof SyntaxError, dynamic.code);
          const viaStatic = await import("./static.js").catch(error => error);
          console.log("import source:", viaStatic instanceof SyntaxError, viaStatic.code);
          console.log("file:", (await import("./add.wasm")).default === path.join(import.meta.dir, "add.wasm"));
        `,
        "static.js": `import source mod from "./add.wasm";`,
        "add.wasm": ADD_WASM,
      },
      "main.js",
      [],
      { env: { BUN_JSC_useWasm: "0" } },
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "WebAssembly: undefined",
      "import.source(): true ERR_SOURCE_PHASE_NOT_DEFINED",
      "import source: true ERR_SOURCE_PHASE_NOT_DEFINED",
      "file: true",
    ]);
    expect(exitCode).toBe(0);
  });

  // With the option off the engine cannot parse a file that has either form, so each is in a file of its own.
  test("BUN_JSC_useSourcePhaseImports=0 turns source phase imports off in the engine", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "main.js": `
          console.log("prototype:", Object.getPrototypeOf(WebAssembly.Module) === Function.prototype);
          for (const file of ["./static.js", "./dynamic.js"]) {
            const error = await import(file).catch(error => error);
            console.log(file, "->", error instanceof SyntaxError, error.message);
          }
          console.log("evaluated:", globalThis.evaluated ?? 0);
        `,
        "static.js": `import source mod from "./add.wasm";\nglobalThis.evaluated = 1;`,
        "dynamic.js": `globalThis.evaluated = 1;\nexport const load = () => import.source("./add.wasm");`,
        "add.wasm": ADD_WASM,
      },
      "main.js",
      [],
      { env: { BUN_JSC_useSourcePhaseImports: "0" } },
    );
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "prototype: true",
      "./static.js -> true Unexpected identifier 'mod'. Expected 'from' before imported module name.",
      `./dynamic.js -> true Unexpected identifier 'source'. "import." can only be followed with meta or defer.`,
      "evaluated: 0",
    ]);
    expect(exitCode).toBe(0);
  });

  // The three modules have one length and differ in one byte, so a reload never reads a module that is half written.
  const reloadTimeout = 30_000;
  test.each(["--hot", "--watch"])(
    "%s reloads the module source of a .wasm file that changes",
    async flag => {
      const withOperator = (opcode: number) => Buffer.from(ADD_WASM.map(byte => (byte === 0x6a ? opcode : byte)));
      using dir = tempDir("import-source-reload", {
        "add.wasm": ADD_WASM,
        "main.js": `
          import source mod from "./add.wasm";
          // Until the other end of stdin is closed: a test that times out never gets to kill this process.
          globalThis.keepAlive ??= Bun.stdin.text().then(() => process.exit());
          const result = new WebAssembly.Instance(mod).exports.add(5, 3);
          console.log(JSON.stringify({ result, isNewObject: globalThis.previous !== mod }));
          globalThis.previous = mod;
        `,
      });
      // Outside the watched directory, or every trace line written would itself be a watcher event.
      using traceDir = tempDir("import-source-reload-trace", {});
      const trace = join(String(traceDir), "events.jsonl");
      await using proc = Bun.spawn({
        cmd: [bunExe(), flag, "main.js"],
        env: { ...bunEnv, BUN_WATCHER_TRACE: trace },
        cwd: String(dir),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      const reader = proc.stdout.getReader();
      const decoder = new TextDecoder();
      let output = "";
      let waitingFor = "";

      // Fires just before the runner's timeout so the failure reports what was seen.
      const stuck = Promise.withResolvers<never>();
      const watchdog = setTimeout(() => {
        stuck.reject(
          new Error(
            `${flag} did not print ${waitingFor}\n` +
              `stdout: ${JSON.stringify(output)}\n` +
              `watcher events: ${existsSync(trace) ? readFileSync(trace, "utf8") : "none"}`,
          ),
        );
      }, reloadTimeout - 5_000);
      using _ = { [Symbol.dispose]: () => clearTimeout(watchdog) };

      // One write can trigger several reloads, so ignore anything printed before the expected line.
      async function line(expected: string, after: string) {
        waitingFor = `${expected} after ${after}`;
        while (!output.split("\n").slice(0, -1).includes(expected)) {
          const { value, done } = await Promise.race([reader.read(), stuck.promise]);
          if (done) break;
          output += decoder.decode(value, { stream: true });
        }
        expect(output.split("\n")).toContain(expected);
      }

      const file = join(String(dir), "add.wasm");
      await line(`{"result":8,"isNewObject":true}`, "it was started");
      // i32.sub for i32.add, written in place.
      writeFileSync(file, withOperator(0x6b), { flag: "r+" });
      await line(`{"result":2,"isNewObject":true}`, "add.wasm was written in place");
      // i32.mul, renamed over the file. Not on Windows, where renameSync() onto a watched file can fail with EPERM.
      if (!isWindows) {
        const replacement = join(String(traceDir), "replacement.wasm");
        writeFileSync(replacement, withOperator(0x6c));
        renameSync(replacement, file);
        await line(`{"result":15,"isNewObject":true}`, "add.wasm was replaced by a rename");
      }
    },
    reloadTimeout,
  );

  // Each row prints what the source phase gives, what it gives a second time, and the default export at the evaluation phase.
  const requestTwice = (request: string) => `
    const sourcePhase = await import.source(${request}).catch(error => error);
    const again = await import.source(${request}).catch(error => error);
    const evaluationPhase = await import(${request}).then(namespace => namespace.default, error => error);
  `;
  const pathOf = (name: string) => JSON.stringify(`<dir>/${name}`);
  const text = JSON.stringify(ADD_WASM.toString());
  const notDefined = "SyntaxError ERR_SOURCE_PHASE_NOT_DEFINED";
  type ModuleSourceRow = {
    // Defines sourcePhase, again and evaluationPhase.
    code: string;
    // add.wasm is always there.
    files?: DirectoryTree;
    args?: string[];
    // Where bun reads the code from. The default is the file main.js.
    importer?: "-e" | "--print" | "stdin";
    expected: [sourcePhase: string, again: string, evaluationPhase: string];
  };
  test.each<[string, ModuleSourceRow]>([
    [
      'a file of another extension that is imported with { type: "wasm" }, by import source',
      {
        code: `
          import source sourcePhase from "./add.bin" with { type: "wasm" };
          import evaluationPhase from "./add.bin" with { type: "wasm" };
          const again = await import.source("./add.bin", { with: { type: "wasm" } });
        `,
        files: { "add.bin": ADD_WASM },
        expected: ["Module", "the same object", pathOf("add.bin")],
      },
    ],
    [
      'a file of another extension that is imported with { type: "wasm" }, by import.source()',
      {
        code: requestTwice(`"./add.bin", { with: { type: "wasm" } }`),
        files: { "add.bin": ADD_WASM },
        expected: ["Module", "the same object", pathOf("add.bin")],
      },
    ],
    [
      'a .wasm file that is imported with { type: "webassembly" }: the one of the import without attributes',
      {
        code: `
          import source sourcePhase from "./add.wasm" with { type: "webassembly" };
          import source again from "./add.wasm";
          import evaluationPhase from "./add.wasm" with { type: "webassembly" };
        `,
        expected: ["Module", "the same object", pathOf("add.wasm")],
      },
    ],
    [
      "a file that --loader gives the wasm loader",
      {
        code: requestTwice(`"./add.x"`),
        files: { "add.x": ADD_WASM },
        args: ["--loader", ".x:wasm"],
        expected: ["Module", "the same object", pathOf("add.x")],
      },
    ],
    [
      "a file that bunfig.toml gives the wasm loader",
      {
        code: requestTwice(`"./add.x"`),
        files: { "add.x": ADD_WASM, "bunfig.toml": `[loader]\n".x" = "wasm"\n` },
        expected: ["Module", "the same object", pathOf("add.x")],
      },
    ],
    [
      "a file without an extension that starts with the magic number of WebAssembly",
      {
        code: requestTwice(`"./add"`),
        files: { add: ADD_WASM },
        expected: ["Module", "the same object", pathOf("add")],
      },
    ],
    [
      "a .wasm file that -e code imports",
      {
        code: requestTwice(`"./add.wasm"`),
        importer: "-e",
        expected: ["Module", "the same object", pathOf("add.wasm")],
      },
    ],
    [
      "a .wasm file that code on stdin imports",
      {
        code: requestTwice(`"./add.wasm"`),
        importer: "stdin",
        expected: ["Module", "the same object", pathOf("add.wasm")],
      },
    ],
    [
      "a .wasm file that --print code imports",
      {
        code: requestTwice(`"./add.wasm"`),
        importer: "--print",
        expected: ["Module", "the same object", pathOf("add.wasm")],
      },
    ],
    [
      "a specifier that onResolve of a plugin redirects to a .wasm file",
      {
        code: `
          import path from "node:path";
          Bun.plugin({
            name: "redirect",
            setup(build) {
              build.onResolve({ filter: /^virtual:add$/ }, () => ({ path: path.join(import.meta.dir, "add.wasm") }));
            },
          });
          ${requestTwice(`"virtual:add"`)}
        `,
        expected: ["Module", "the same object", pathOf("add.wasm")],
      },
    ],
    [
      "a .wasm file that onLoad of a plugin returns nothing for",
      {
        code: `
          Bun.plugin({
            name: "declines",
            setup(build) {
              build.onLoad({ filter: /\\.wasm$/ }, () => undefined);
            },
          });
          ${requestTwice(`"./add.wasm"`)}
        `,
        expected: ["Module", "the same object", pathOf("add.wasm")],
      },
    ],
    [
      'a .wasm file that is first imported with { type: "file" }: none',
      {
        code: requestTwice(`"./add.wasm", { with: { type: "file" } }`),
        expected: [notDefined, notDefined, pathOf("add.wasm")],
      },
    ],
    [
      'a .wasm file that is first imported with { type: "text" }: none',
      {
        code: requestTwice(`"./add.wasm", { with: { type: "text" } }`),
        expected: [notDefined, notDefined, text],
      },
    ],
    [
      'a .wasm file that is imported with { type: "json" }: the SyntaxError of JSON.parse',
      {
        code: requestTwice(`"./add.wasm", { with: { type: "json" } }`),
        expected: ["SyntaxError JSON Parse error", "SyntaxError JSON Parse error", "SyntaxError JSON Parse error"],
      },
    ],
    [
      "a .wasm file that bunfig.toml gives the file loader: none",
      {
        code: requestTwice(`"./add.wasm"`),
        files: { "bunfig.toml": `[loader]\n".wasm" = "file"\n` },
        expected: [notDefined, notDefined, pathOf("add.wasm")],
      },
    ],
    [
      "a .wasm file that --loader gives the text loader: none",
      {
        code: requestTwice(`"./add.wasm"`),
        args: ["--loader", ".wasm:text"],
        expected: [notDefined, notDefined, text],
      },
    ],
    [
      "a .wasm file with ?url: none",
      { code: requestTwice(`"./add.wasm?url"`), expected: [notDefined, notDefined, pathOf("add.wasm")] },
    ],
    [
      "a .wasm file with ?raw: none",
      { code: requestTwice(`"./add.wasm?raw"`), expected: [notDefined, notDefined, text] },
    ],
    [
      "a .wasm file with ?init: none",
      { code: requestTwice(`"./add.wasm?init"`), expected: [notDefined, notDefined, "function"] },
    ],
    [
      "a .wasm file with ?inline: none",
      {
        code: requestTwice(`"./add.wasm?inline"`),
        expected: [
          notDefined,
          notDefined,
          JSON.stringify("data:application/wasm;base64," + ADD_WASM.toString("base64")),
        ],
      },
    ],
    [
      "a .wasm file with ?worker: none",
      { code: requestTwice(`"./add.wasm?worker"`), expected: [notDefined, notDefined, "function"] },
    ],
    [
      "a blob: URL of the bytes of a .wasm file: none",
      {
        code: `
          const bytes = await Bun.file(new URL("./add.wasm", import.meta.url)).bytes();
          const url = URL.createObjectURL(new Blob([bytes], { type: "application/wasm" }));
          const sourcePhase = await import.source(url).catch(error => error);
          const again = await import.source(url).catch(error => error);
          const evaluationPhase = await import(url).then(namespace => (namespace.default === url ? "the URL" : namespace.default));
        `,
        expected: [notDefined, notDefined, JSON.stringify("the URL")],
      },
    ],
    [
      "a .wasm file that onLoad of a plugin returns other bytes for: none",
      {
        code: `
          Bun.plugin({
            name: "contents",
            setup(build) {
              // A module with no section.
              build.onLoad({ filter: /\\.wasm$/ }, () => ({ contents: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) }));
            },
          });
          ${requestTwice(`"./add.wasm"`)}
        `,
        expected: [notDefined, notDefined, pathOf("add.wasm")],
      },
    ],
  ])("the module source of %s", async (_, { code, files, args = [], importer, expected }) => {
    const program = `
      ${code}
      const show = value =>
        value instanceof WebAssembly.Module
          ? "Module"
          : value instanceof Error
            ? value.name + " " + (value.code ?? value.message.split(":")[0])
            : typeof value !== "string"
              ? typeof value
              : JSON.stringify(value.startsWith(import.meta.dir) ? "<dir>/" + value.slice(import.meta.dir.length + 1) : value);
      const outcome = [show(sourcePhase), again === sourcePhase ? "the same object" : show(again), show(evaluationPhase)];
      ${importer === "--print" ? `outcome.join("\\n")` : `console.log(outcome.join("\\n"));`}
    `;
    const tree: DirectoryTree = { "add.wasm": ADD_WASM, ...files };
    const { stdout, stderr, exitCode } =
      importer === "stdin"
        ? await run(tree, "-", args, { stdin: program })
        : importer
          ? await run(tree, program, [...args, importer])
          : await run({ ...tree, "main.js": program }, "main.js", args);
    expect(stderr).toBe("");
    expect(stdout.split("\n").filter(Boolean)).toEqual(expected);
    expect(exitCode).toBe(0);
  });
});

test.concurrent.each(["import", "require"])("a source phase import below %s() runs no CommonJS module", async load => {
  const { stdout, stderr, exitCode } = await run({
    "main.js": `
      globalThis.runs = 0;
      try {
        await ${load}("./untranspiled.mjs");
      } catch (error) {
        console.log(runs, error.code);
      }
      try {
        require("./dep.cjs");
      } catch (error) {
        console.log(runs, error.message);
      }
      console.log(require("./dep.cjs").run, (await import("./dep.cjs")).run);
    `,
    "untranspiled.mjs": `// @bun\nimport source dep from "./dep.cjs";`,
    "dep.cjs": `if ((exports.run = ++runs) === 1) throw new Error("first run");`,
  });
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "0 ERR_SOURCE_PHASE_NOT_DEFINED\n1 first run\n2 2\n",
    stderr: "",
    exitCode: 0,
  });
});
