// https://github.com/oven-sh/bun/issues/10428
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const isolationFlags: [string[]][] = [[[]], [["--isolate"]], [["--isolate=modules"]]];

// Each fixture pushes what happens to `globalThis.events`, in order, and a final test prints it.
const modules = {
  "mod.ts": `
    (globalThis.events ??= []).push("load mod");
    export const value = "real";
    export default "real default";
    export function self(this: unknown) { return this; }
  `,
  "side.ts": `
    import { value } from "./mod";
    (globalThis.events ??= []).push("load side");
    export const captured = value;
  `,
  "other.ts": `
    (globalThis.events ??= []).push("load other");
    export const other = "other";
  `,
};
const print = `test("print", () => console.log(JSON.stringify(globalThis.events ?? [])));`;

async function run(
  files: Record<string, string>,
  args: string[] = ["hoist.test.ts"],
  env: Record<string, string> = {},
) {
  using dir = tempDir("mock-hoist", { ...modules, ...files });
  return await runIn(String(dir), args, env);
}

async function runIn(cwd: string, args: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...args],
    env: { ...bunEnv, ...env },
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function events(files: Record<string, string>, args?: string[]) {
  const { stdout, stderr, exitCode } = await run(files, args);
  expect(stderr).toContain(" 0 fail");
  expect(exitCode).toBe(0);
  // --parallel forwards its workers' output to stderr.
  return (stdout + stderr)
    .split("\n")
    .filter(line => line.startsWith("["))
    .map(line => JSON.parse(line));
}

describe.concurrent("hoisting", () => {
  test.each([
    [`import { test, vi } from "vitest";`, "vi.mock"],
    [`import { test, vi } from "bun:test";`, "vi.mock"],
    [`import { test, jest } from "bun:test";`, "jest.mock"],
    [`import { test, jest } from "@jest/globals";`, "jest.mock"],
    [`import { test, vi as aliased } from "vitest";`, "aliased.mock"],
    [`import { test, jest as aliased } from "@jest/globals";`, "aliased.mock"],
    [``, "vi.mock"],
    [``, "jest.mock"],
  ])("%s %s() runs before the imports", async (header, mock) => {
    expect(
      await events({
        "hoist.test.ts": `
          ${header}
          import { captured } from "./side";
          ${mock}("./mod", () => ({ value: "mocked" }));
          events.push(captured);
          ${print}
        `,
      }),
    ).toEqual([["load side", "mocked"]]);
  });

  // The boolean is whether babel-jest hoists the chain.
  test.each([
    [`jest.mock("./mod", () => ({ value: "mocked" })).mock("./other", () => ({ other: "mocked" }))`, true],
    [
      `jest.unmock("./side").mock("./mod", () => ({ value: "mocked" })).mock("./other", () => ({ other: "mocked" }))`,
      true,
    ],
    [`await jest.mock("./mod", () => ({ value: "mocked" })).mock("./other", () => ({ other: "mocked" }))`, true],
    [`jest.mock("./mod", () => ({ value: "mocked" })).doMock("./other", () => ({ other: "mocked" }))`, false],
    [`jest.doMock("./mod", () => ({ value: "mocked" })).mock("./other", () => ({ other: "mocked" }))`, false],
    [
      `jest.mock("./mod", () => ({ value: "mocked" })).useRealTimers().mock("./other", () => ({ other: "mocked" }))`,
      false,
    ],
    [
      `jest.mock("./mod", () => ({ value: "mocked" })).mock("./other", () => ({ other: "mocked" })).dontMock("./side")`,
      false,
    ],
    [
      `const same = jest.mock("./mod", () => ({ value: "mocked" })).mock("./other", () => ({ other: "mocked" }))`,
      false,
    ],
  ])("a chain: %s", async (chain, isHoisted) => {
    expect(
      await events({
        "hoist.test.ts": `
          import { value } from "./mod";
          import { other } from "./other";
          ${chain};
          (globalThis.events ??= []).push(value, other);
          ${print}
        `,
      }),
      // A mock that isn't hoisted still patches the exports of the already-loaded modules.
    ).toEqual([isHoisted ? ["mocked", "mocked"] : ["load mod", "load other", "mocked", "mocked"]]);
  });

  test.each([
    ["hoist.test.js", ["load other", "load side", "mocked"]],
    ["hoist.test.mjs", ["load other", "load side", "mocked"]],
    ["hoist.test.jsx", ["load other", "load side", "mocked"]],
    // TypeScript removes the unused import.
    ["hoist.test.ts", ["load side", "mocked"]],
    ["hoist.test.mts", ["load side", "mocked"]],
    ["hoist.test.tsx", ["load side", "mocked"]],
  ])("in %s", async (name, expected) => {
    expect(
      await events(
        {
          [name]: `
            import { test, vi } from "vitest";
            import { other } from "./other";
            import { captured } from "./side";
            vi.mock("./mod", () => ({ value: "mocked" }));
            events.push(captured);
            ${print}
          `,
        },
        [name],
      ),
    ).toEqual([expected]);
  });

  test("every shape of import reads the mock", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import def from "./mod";
          import { value } from "./mod";
          import { value as renamed, "quoted name" as quoted } from "./mod";
          import * as ns from "./mod";
          import def2, { value as value2 } from "./mod";
          import def3, * as ns2 from "./mod";
          import "./other";
          import {} from "./side";
          vi.mock("./mod", () => ({ default: "mocked default", value: "mocked", "quoted name": "quoted" }));
          events.push(def, value, renamed, quoted, ns.value, ns.default, def2, value2, def3, ns2.value, ns === ns2);
          events.push({ def, value }, Object.keys(ns));
          ${print}
        `,
      }),
    ).toEqual([
      [
        "load other",
        "load side",
        "mocked default",
        "mocked",
        "mocked",
        "quoted",
        "mocked",
        "mocked default",
        "mocked default",
        "mocked",
        "mocked default",
        "mocked",
        true,
        { def: "mocked default", value: "mocked" },
        ["default", "value", "quoted name"],
      ],
    ]);
  });

  test("an import is a live binding", async () => {
    expect(
      await events({
        "counter.ts": `export let count = 0; export function increment() { count++; }`,
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import def, { value } from "./mod";
          import { count, increment } from "./counter";
          vi.mock("./mod", () => ({ default: "first default", value: "first" }));
          test("mock again", () => {
            (globalThis.events ??= []).push(def, value, count);
            increment();
            vi.mock("./mod", () => ({ default: "second default", value: "second" }));
            events.push(def, value, count);
          });
          ${print}
        `,
      }),
    ).toEqual([["first default", "first", 0, "second default", "second", 1]]);
  });

  test("a call of an import has no this", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import { self } from "./mod";
          import * as ns from "./mod";
          vi.mock("./unrelated", () => ({}));
          events.push(self() === undefined, self\`\` === undefined, self?.() === undefined, ns.self() === ns, new self() instanceof self);
          ${print}
        `,
      }),
    ).toEqual([["load mod", true, true, true, true, true]]);
  });

  test("a call of an import has no this, however the callee is written", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import { self } from "./mod";
          vi.mock("./unrelated", () => ({}));
          enum Initializer { A = self() as any }
          events.push(
            [(0, self)(), (true ? self : null)(), (false ? null : self)(), (null ?? self)(), (1 && self)(), (0 || self)()],
            [(0, self)\`\`, (true ? self : null)\`\`, (0, self)?.()],
            Object.keys(Initializer),
          );
          ${print}
        `,
      }),
    ).toEqual([["load mod", [null, null, null, null, null, null], [null, null, null], ["A", "undefined"]]]);
  });

  test("hoisted statements, then imports, then the rest, each in source order", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          (globalThis.events ??= []).push("body 1");
          import { test, vi, jest } from "bun:test";
          vi.hoisted(() => (globalThis.events ??= []).push("hoisted 1"));
          import "./other";
          jest.mock((events.push("hoisted 2"), "./a"), () => ({}));
          events.push("body 2", typeof captured);
          const three = vi.hoisted(() => events.push("hoisted 3"));
          vi.mock((events.push("hoisted 4"), "./b"), () => ({}));
          import { captured } from "./side";
          events.push("body 3", three);
          ${print}
        `,
      }),
    ).toEqual([
      [
        "hoisted 1",
        "hoisted 2",
        "hoisted 3",
        "hoisted 4",
        "load other",
        "load mod",
        "load side",
        "body 1",
        "body 2",
        "string",
        "body 3",
        3,
      ],
    ]);
  });

  test("vi.hoisted in every form", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import { value } from "./mod";
          vi.hoisted(() => { (globalThis.events ??= []).push("statement"); });
          await vi.hoisted(async () => { await 1; events.push("awaited statement"); });
          const constant = vi.hoisted(() => "const");
          let variable = vi.hoisted(() => "let");
          var old = vi.hoisted(() => "var");
          const { a, b: [b] } = vi.hoisted(() => ({ a: "a", b: ["b"] }));
          const awaited = await vi.hoisted(async () => "awaited");
          const first = "first", second = vi.hoisted(() => first + " second");
          export const exported = vi.hoisted(() => "exported");
          const typed = vi.hoisted<string>(() => "typed") as string;
          vi.mock("./mod", () => ({ value: [constant, variable, old, a, b, awaited, second, exported, typed] }));
          events.push(value);
          ${print}
        `,
      }),
    ).toEqual([
      [
        "statement",
        "awaited statement",
        ["const", "let", "var", "a", "b", "awaited", "first second", "exported", "typed"],
      ],
    ]);
  });

  test("unmock is hoisted", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi, jest } from "bun:test";
          import "./mod";
          vi.hoisted(() => {
            const unmock = path => { (globalThis.events ??= []).push("unmock " + path); };
            Object.defineProperty(vi, "unmock", { value: unmock, configurable: true });
            Object.defineProperty(jest, "unmock", { value: unmock, configurable: true });
          });
          vi.unmock("./a");
          jest.unmock("./b");
          ${print}
        `,
      }),
    ).toEqual([["unmock ./a", "unmock ./b", "load mod"]]);
  });

  test("an awaited vi.mock is hoisted", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import { captured } from "./side";
          await vi.mock("./mod", () => ({ value: "mocked" }));
          events.push(captured);
          ${print}
        `,
      }),
    ).toEqual([["load side", "mocked"]]);
  });

  test("a builtin and a package are mocked before the imports", async () => {
    expect(
      await events({
        "node_modules/pkg/package.json": `{ "name": "pkg", "main": "index.js" }`,
        "node_modules/pkg/index.js": `(globalThis.events ??= []).push("load pkg"); module.exports = { name: "real" };`,
        "uses.ts": `
          import { existsSync } from "node:fs";
          import pkg from "pkg";
          export const exists = existsSync("/"), name = pkg.name;
        `,
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import { exists, name } from "./uses";
          import fs, { existsSync } from "node:fs";
          vi.mock("node:fs", () => ({ default: { existsSync: () => "default" }, existsSync: () => "mocked" }));
          vi.mock("pkg", () => ({ default: { name: "mocked" } }));
          (globalThis.events ??= []).push(exists, name, existsSync("/"), fs.existsSync("/"));
          ${print}
        `,
      }),
    ).toEqual([["mocked", "mocked", "mocked", "default"]]);
  });

  test.each(["pkg", "./mod", "node:os"])(
    "as in Jest, a default import of %s gets the object that a jest.mock() factory returns",
    async specifier => {
      expect(
        await events(
          {
            "node_modules/pkg/package.json": `{ "name": "pkg", "main": "index.js" }`,
            "node_modules/pkg/index.js": `exports.name = () => "real";`,
            "uses.ts": `
            import all from "${specifier}";
            export const name = () => all.name();
          `,
            "hoist.test.ts": `
            import { test, jest } from "bun:test";
            import { name } from "./uses";
            import all, * as namespace from "${specifier}";
            jest.mock("${specifier}", () => ({ name: () => "mocked" }));
            (globalThis.events ??= []).push(name(), all.name(), namespace.default === all, require("${specifier}") === all);
            ${print}
          `,
            "marked.test.ts": `
            import { test, jest } from "bun:test";
            import all, { name } from "${specifier}";
            jest.mock("${specifier}", () => ({ __esModule: true, name: () => "mocked" }));
            (globalThis.events ??= []).push(name(), typeof all);
            ${print}
          `,
            "own.test.ts": `
            import { test, jest } from "bun:test";
            import all from "${specifier}";
            jest.mock("${specifier}", () => ({ __esModule: true, default: "own default" }));
            (globalThis.events ??= []).push(all);
            ${print}
          `,
          },
          ["--isolate", "hoist.test.ts", "marked.test.ts", "own.test.ts"],
        ),
      ).toEqual([["mocked", "mocked", true, true], ["mocked", "undefined"], ["own default"]]);
    },
  );

  test("in a file that a test imports", async () => {
    expect(
      await events({
        "setup.ts": `
          import { vi } from "vitest";
          import { captured } from "./side";
          vi.mock("./mod", () => ({ value: "mocked" }));
          export const copy = captured;
        `,
        "hoist.test.ts": `
          import { test } from "bun:test";
          import { copy } from "./setup";
          events.push(copy);
          ${print}
        `,
      }),
    ).toEqual([["load side", "mocked"]]);
  });

  test("JSX", async () => {
    expect(
      await events(
        {
          "node_modules/react/package.json": `{ "name": "react" }`,
          "node_modules/react/jsx-dev-runtime.js": `exports.jsxDEV = (type, props) => ({ type, props }); exports.Fragment = "fragment";`,
          "node_modules/react/jsx-runtime.js": `exports.jsx = exports.jsxs = (type, props) => ({ type, props }); exports.Fragment = "fragment";`,
          "component.tsx": `(globalThis.events ??= []).push("load component"); export function Component() {} export const name = "real";`,
          "hoist.test.tsx": `
          import { test, vi } from "vitest";
          import { Component, name } from "./component";
          vi.mock("./component", () => ({ Component: "mocked", name: "mocked name" }));
          const element = <Component name={name}><></></Component>;
          (globalThis.events ??= []).push(element.type, element.props.name, element.props.children.type);
          ${print}
        `,
        },
        ["hoist.test.tsx"],
      ),
    ).toEqual([["mocked", "mocked name", "fragment"]]);
  });
});

describe.concurrent("imports that stay static", () => {
  test("a type-only import is still removed", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import type { A } from "./does-not-exist-1";
          import { type B } from "./does-not-exist-2";
          import { C } from "./does-not-exist-3";
          import D, * as E from "./does-not-exist-4";
          import { value, Unused } from "./mod";
          vi.mock("./mod", () => ({ value: "mocked" }));
          const typed: A | B | C | D | E.F | Unused = value;
          (globalThis.events ??= []).push(typed);
          ${print}
        `,
      }),
    ).toEqual([["mocked"]]);
  });

  test("an import with attributes", async () => {
    expect(
      await events({
        "data.ts": `not typescript`,
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import text from "./data.ts" with { type: "text" };
          import { value } from "./mod";
          vi.mock("./mod", () => ({ value: "mocked" }));
          function read() { return text; }
          (globalThis.events ??= []).push(text, value, read.toString().replace(/\\s+/g, " "));
          ${print}
        `,
      }),
    ).toEqual([["not typescript", "mocked", "function read() { return text; }"]]);
  });

  test("import defer", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import defer * as deferred from "./other";
          import { value } from "./mod";
          vi.mock("./mod", () => ({ value: "mocked" }));
          (globalThis.events ??= []).push(value);
          events.push(deferred.other);
          ${print}
        `,
      }),
    ).toEqual([["mocked", "load other", "other"]]);
  });

  test("export from, and an import that an export clause names", async () => {
    expect(
      await events({
        "reexports.ts": `
          import { vi } from "vitest";
          import { other } from "./other";
          import * as ns from "./other";
          import { value } from "./mod";
          export { value as fromClause } from "./mod";
          export * from "./side";
          vi.mock("./unrelated", () => ({}));
          export { other, other as renamed, ns };
          export const read = () => [other, value];
        `,
        "hoist.test.ts": `
          import { test } from "bun:test";
          import * as all from "./reexports";
          events.push(Object.keys(all), all.other, all.renamed, all.ns.other, all.fromClause, all.captured, all.read());
          events.push(all.read.toString().replace(/\\s+/g, " "));
          ${print}
        `,
      }),
    ).toEqual([
      [
        "load other",
        "load mod",
        "load side",
        ["captured", "fromClause", "ns", "other", "read", "renamed"],
        "other",
        "other",
        "other",
        "real",
        "real",
        ["other", "real"],
        "() => [other, import_mod$1.value]",
      ],
    ]);
  });

  test(`"bun"`, async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import Bun2, { version } from "bun";
          import * as ns from "bun";
          import { value } from "./mod";
          vi.mock("./mod", () => ({ value: [Bun2 === Bun, version === Bun.version, ns.version === Bun.version] }));
          (globalThis.events ??= []).push(value);
          ${print}
        `,
      }),
    ).toEqual([[[true, true, true]]]);
  });
});

describe.concurrent("not hoisted", () => {
  // The real module loads first, and read.toString() shows that the import binding wasn't rewritten.
  const unchanged = ["load mod", "load side", "real", "function read() { return captured; }"];
  const body = `
    function read() { return captured; }
    events.push(captured, read.toString().replace(/\\s+/g, " "));
    ${print}
  `;

  test.each([
    [
      "a local vi",
      `const vi = { mock() {}, hoisted() {} }; vi.mock("./mod", () => ({ value: "mocked" })); vi.hoisted(() => {});`,
    ],
    ["a local jest", `function jest() {} jest.mock = () => {}; jest.mock("./mod", () => ({ value: "mocked" }));`],
    [
      "vi of another module",
      `import { vi } from "./vi"; vi.mock("./mod", () => ({ value: "mocked" })); const x = vi.hoisted(() => {});`,
    ],
    [
      "another export of a test module",
      `import { mock as vi, test } from "bun:test"; vi.mock = () => {}; vi.mock("./mod", () => ({ value: "mocked" }));`,
    ],
    ["mock.module", `import { mock, test } from "bun:test"; mock.module("./mod", () => ({ value: "mocked" }));`],
    [
      "doMock",
      `vi.doMock = jest.doMock = () => {}; vi.doMock("./mod", () => ({ value: "mocked" })); jest.doMock("./mod", () => ({ value: "mocked" }));`,
    ],
    ["doUnmock and dontMock", `vi.doUnmock = jest.dontMock = () => {}; vi.doUnmock("./mod"); jest.dontMock("./mod");`],
    ["jest.hoisted", `jest.hoisted = () => {}; jest.hoisted(() => {}); const x = jest.hoisted(() => {});`],
    ["a using declaration", `using x = vi.hoisted(() => ({ [Symbol.dispose]() {} }));`],
    ["a block", `{ vi.mock("./mod", () => ({ value: "mocked" })); }`],
    ["an if", `if (true) vi.mock("./mod", () => ({ value: "mocked" }));`],
    ["a function", `(() => { vi.mock("./mod", () => ({ value: "mocked" })); const x = vi.hoisted(() => 1); })();`],
    ["part of an expression", `void vi.mock("./mod", () => ({ value: "mocked" })); const x = [vi.hoisted(() => 1)];`],
    [
      "an optional chain",
      `vi?.mock("./mod", () => ({ value: "mocked" })); vi.mock?.("./mod", () => ({ value: "mocked" }));`,
    ],
    ["a computed member", `vi["mock"]("./mod", () => ({ value: "mocked" }));`],
    ["a reference", `const { mock } = vi; mock("./mod", () => ({ value: "mocked" })); vi.mock;`],
    ["no mock", ``],
  ])("%s", async (_, statements) => {
    expect(
      await events({
        "vi.ts": `export const vi = { mock() {}, hoisted() {} };`,
        "hoist.test.ts": `
          import { captured } from "./side";
          ${statements}
          ${body}
        `,
      }),
    ).toEqual([unchanged]);
  });

  test("a nested vi.mock runs in place in a file that hoists another", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "vitest";
          import { value } from "./mod";
          import { other } from "./other";
          vi.mock("./mod", () => ({ value: "mocked" }));
          events.push(value, other);
          { vi.mock("./other", () => ({ other: "mocked in a block" })); }
          events.push(other);
          test("in a test", () => {
            vi.mock("./other", () => ({ other: "mocked in a test" }));
            events.push(other);
          });
          ${print}
        `,
      }),
    ).toEqual([["load other", "mocked", "other", "mocked in a block", "mocked in a test"]]);
  });

  test.each([
    ["a file without any test API", ``],
    ["a file that hoists", `import { value } from "./mod"; vi.mock("./mod", () => ({ value: "mocked" }));`],
  ])("a call into another block of a TypeScript namespace keeps its this: %s", async (_, header) => {
    expect(
      await events({
        "registry.ts": `
          ${header}
          export namespace Registry {
            export function isThis(this: unknown, ..._: unknown[]) { return this === Registry; }
          }
          export namespace Registry {
            export function calls() { return [isThis(), isThis\`\`, isThis?.()]; }
          }
        `,
        "hoist.test.ts": `
          import { Registry } from "./registry";
          (globalThis.events ??= []).push(Registry.calls(), Registry.calls.toString().replace(/\\s+/g, " "));
          ${print}
        `,
      }),
    ).toEqual([
      [[true, true, true], "function calls() { return [Registry.isThis(), Registry.isThis``, Registry.isThis?.()]; }"],
    ]);
  });

  test("without a hoisted statement the module has no top-level await", async () => {
    expect(
      await events({
        "sync.ts": `import { captured } from "./side"; export { captured }; { vi.mock("./unrelated", () => ({})); }`,
        "hoist.test.ts": `
          const { captured } = require("./sync.ts");
          events.push(captured);
          ${print}
        `,
      }),
    ).toEqual([["load mod", "load side", "real"]]);
  });
});

describe.concurrent("vi.mock(import(path))", () => {
  test("names the module without importing it", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi, jest } from "bun:test";
          import { value } from "./mod";
          import { other } from "./other";
          vi.mock(import("./mod"), () => ({ value: "mocked" }));
          vi.mock(await import("./other"), () => ({ other: "mocked other" }));
          (globalThis.events ??= []).push(value, other);
          const paths = [];
          for (const api of [vi, jest])
            for (const name of ["mock", "unmock", "doMock", "doUnmock"])
              Object.defineProperty(api, name, { value: path => { paths.push(path); }, configurable: true });
          test("anywhere", async () => {
            const path = "./variable";
            vi.mock(import("./a"));
            vi.unmock(import("./b"));
            vi.doMock(import("./c"), () => ({}));
            vi.doUnmock(await import("./d"));
            jest.mock(import("./e", { with: { type: "text" } }));
            jest.doMock(import(path));
            events.push(paths);
          });
          ${print}
        `,
      }),
    ).toEqual([["mocked", "mocked other", ["./a", "./b", "./c", "./d", "./e", "./variable"]]]);
  });

  test.each(["vi.mock", "vi.unmock", "jest.doMock", "jest.doUnmock"])(
    "%s() in dead code, in a module that uses no other test API",
    async mock => {
      expect(
        await events({
          "dead.js": `
            if (false) ${mock}(import("./mod", class {}), class { static {} });
            (globalThis.events ??= []).push("load dead");
          `,
          "hoist.test.ts": `
            import "./dead.js";
            ${print}
          `,
        }),
      ).toEqual([["load dead"]]);
    },
  );

  // Each of these opens a scope. Dropping it must not desync the visit pass, which walks scopes in parse order.
  test.each([
    `class {}`,
    `class { static {} }`,
    `(() => ({}))()`,
    `function () {}`,
    `{ with: { get type() { return "js"; } } }`,
  ])("drops the options of the import: %s", async options => {
    expect(
      await events({
        "hoist.test.ts": `
          import { value } from "./mod";
          vi.mock(import("./mod", ${options}), () => ({ value: "mocked" }));
          jest.unmock(await import((() => "./unrelated")(), ${options}));
          function shadows(value) { return value; }
          (globalThis.events ??= []).push(value, shadows("parameter"));
          test("nested", () => {
            vi.doUnmock(import("./unrelated", ${options}));
            events.push((value => value)("nested parameter"));
          });
          ${print}
        `,
      }),
    ).toEqual([["mocked", "parameter", "nested parameter"]]);
  });

  test("nothing inside of the dropped options is resolved", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { value } from "./mod";
          import { other } from "./other";
          vi.mock(import("./mod", { with: other, more: import("./missing"), again: require("./missing") }), () => ({ value: "mocked" }));
          (globalThis.events ??= []).push(value);
          ${print}
        `,
      }),
    ).toEqual([["load other", "mocked"]]);
  });

  test("only applies to the first argument of vi's and jest's mocking methods", async () => {
    expect(
      await events({
        "hoist.test.ts": `
          import { test, vi } from "bun:test";
          const local = { mock: path => path, doMock: path => path };
          vi.other = (...args) => args;
          test("imports", async () => {
            (globalThis.events ??= []).push(
              local.mock(import("./other")) instanceof Promise,
              local.doMock(import("./other")) instanceof Promise,
              vi.other(import("./other"))[0] instanceof Promise,
              vi.other("./other", import("./other"))[1] instanceof Promise,
            );
          });
          ${print}
        `,
      }),
    ).toEqual([[true, true, true, true]]);
  });
});

describe.concurrent("modes", () => {
  const files = {
    "a.test.ts": `
      import { test, expect, vi } from "vitest";
      import { captured } from "./side";
      vi.mock("./mod", () => ({ value: "mocked a" }));
      test("a", () => { expect(captured).toBe("mocked a"); console.log(JSON.stringify(["a", ...events])); });
    `,
    "b.test.ts": `
      import { test, expect, vi } from "vitest";
      import { captured } from "./side";
      import { other } from "./other";
      const hoisted = await vi.hoisted(async () => "mocked b");
      vi.mock("./mod", () => ({ value: hoisted }));
      test("b", () => { expect(captured).toBe("mocked b"); console.log(JSON.stringify(["b", ...events, other])); });
    `,
    "c.test.ts": `
      import { test, expect } from "bun:test";
      import { captured } from "./side";
      test("c", () => { expect(captured).toBe("real"); console.log(JSON.stringify(["c", ...events])); });
    `,
  };

  test.each([["--isolate"], ["--parallel"]])("%s", async flag => {
    const lines = await events(files, [flag, "a.test.ts", "b.test.ts", "c.test.ts"]);
    expect(lines.sort()).toEqual([
      ["a", "load side"],
      ["b", "load side", "load other", "other"],
      ["c", "load mod", "load side"],
    ]);
  });

  test("--preload", async () => {
    expect(
      await events(
        {
          "preload.ts": `
            import { vi } from "vitest";
            import { other } from "./other";
            vi.mock("./mod", () => ({ value: "mocked by " + other }));
          `,
          "hoist.test.ts": `
            import { captured } from "./side";
            events.push(captured);
            ${print}
          `,
        },
        ["--preload", "./preload.ts", "hoist.test.ts"],
      ),
    ).toEqual([["load other", "load side", "mocked by other"]]);
  });

  test.each(["hoist.test.cjs", "hoist.test.js", "hoist.test.cts"])("CommonJS: %s", async name => {
    expect(
      await events(
        {
          "side.cjs": `const { value } = require("./mod.ts"); (globalThis.events ??= []).push("load side"); exports.captured = value;`,
          [name]: `
            "use strict";
            (globalThis.events ??= []).push("body");
            const { captured } = require("./side.cjs");
            jest.mock(((globalThis.events ??= []).push("hoisted 1"), "./mod.ts"), () => ({ value: mocked.value }));
            const mocked = vi.hoisted(() => (events.push("hoisted 2"), { value: "mocked" }));
            events.push(captured, typeof module, this === module.exports);
            ${print}
          `,
        },
        [name],
      ),
    ).toEqual([["hoisted 1", "hoisted 2", "body", "load side", "mocked", "object", true]]);
  });

  test("`bun test` and `bun run` use separate transpiler cache entries", async () => {
    using dir = tempDir("mock-hoist-cache", {
      ...modules,
      "shared.ts": `
        import { vi } from "bun:test";
        import { captured } from "./side";
        vi.mock("./mod", () => ({ value: "mocked" }));
        console.log(captured);
        // ${Buffer.alloc(8192, "x").toString()}
      `,
      "hoist.test.ts": `import "./shared"; test("empty", () => {});`,
    });
    const env = {
      ...bunEnv,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(String(dir), "cache"),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    const results: unknown[] = [];
    for (const cmd of [["shared.ts"], ["test", "hoist.test.ts"], ["shared.ts"], ["test", "hoist.test.ts"]]) {
      await using proc = Bun.spawn({ cmd: [bunExe(), ...cmd], env, cwd: String(dir), stdout: "pipe", stderr: "pipe" });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited, proc.stderr.text()]);
      results.push([stdout.trim().split("\n").at(-1), exitCode]);
    }
    expect(results).toEqual([
      ["real", 0],
      ["mocked", 0],
      ["real", 0],
      ["mocked", 0],
    ]);
  });

  test.each(isolationFlags)("a file restored from the transpiler cache: %j", async flags => {
    using dir = tempDir("mock-hoist-cache", {
      ...modules,
      "hoist.test.ts": `
        import { test, vi } from "bun:test";
        import { captured } from "./side";
        vi.mock("./mod", () => ({ value: "mocked" }));
        events.push(captured);
        ${print}
        // ${Buffer.alloc(8192, "x").toString()}
      `,
    });
    const results: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      const { stdout, exitCode } = await runIn(String(dir), [...flags, "hoist.test.ts"], {
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(String(dir), "cache"),
        BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
      });
      results.push({
        stdout: stdout.trim().split("\n").at(-1),
        exitCode,
        entries: readdirSync(join(String(dir), "cache")).length,
      });
    }
    expect(results).toEqual([
      { stdout: `["load side","mocked"]`, exitCode: 0, entries: 1 },
      { stdout: `["load side","mocked"]`, exitCode: 0, entries: 1 },
    ]);
  });
});

describe.concurrent.each(["jest", "vi"])("a top-level variable in a factory of %s.mock", api => {
  const file = (declaration: string, exported: string, read: string) => ({
    "hoist.test.ts": `
      import { value } from "./mod";
      ${declaration}
      ${api}.mock("./mod", () => ({ value: ${exported} }));
      test("print", () => console.log(JSON.stringify([${read}])));
    `,
  });

  // A declaration of only primitive literals is hoisted with the mocks. babel-jest does that for the first two rows.
  test.each([
    [`const fake = "fake";`, `fake`, `value`, "fake"],
    [`let fake = "fake";`, `fake`, `value`, "fake"],
    [`const mockFake = "fake";`, `mockFake`, `value`, "fake"],
    [`const mockFake = String("fake");`, `() => mockFake`, `value()`, "fake"],
    [`function fake() { return "fake"; }`, `fake()`, `value`, "fake"],
    [`export const fake = "fake";`, `fake`, `value`, "fake"],
    [
      "const a = 1, b = -1.5, c = `c`, d = true, e = null, f = undefined; let g = -2n;",
      `[a, b, c, d, e, typeof f, String(g)]`,
      `value`,
      [1, -1.5, "c", true, null, "undefined", "-2"],
    ],
  ])("%s", async (declaration, exported, read, expected) => {
    expect(await events(file(declaration, exported, read))).toEqual([[expected]]);
  });

  test.each([
    [`const fake = String("fake");`, "fake"],
    [`const mockFake = String("fake");`, "mockFake"],
    ["const fake = `${1}`;", "fake"],
    [`const fake = { a: 1 };`, "fake"],
    [`const fake = -"1";`, "fake"],
    [`const fake = "fake", other = String("other");`, "fake"],
    [`const [fake] = "fake";`, "fake"],
    [`const undefined = String("local"), fake = undefined;`, "fake"],
    [`const local = "local"; const fake = local;`, "fake"],
  ])("stays in its place: %s", async (declaration, name) => {
    const { stderr, exitCode } = await run(file(declaration, name, `value`));
    expect(stderr).toContain(
      `ReferenceError: Cannot access '${name}' before initialization.\nnote: vi.mock() and jest.mock() are hoisted above the file's imports and top-level variables`,
    );
    expect(exitCode).toBe(1);
  });

  test("the same variable with a literal and with a call", async () => {
    expect(await events(file(`const fake = "x";`, `fake`, `value`))).toEqual([["x"]]);
    const { stderr, exitCode } = await run(file(`const fake = String("x");`, `fake`, `value`));
    expect(stderr).toContain(
      `ReferenceError: Cannot access 'fake' before initialization.\nnote: vi.mock() and jest.mock() are hoisted above the file's imports and top-level variables`,
    );
    expect(exitCode).toBe(1);
  });

  test("a var stays in its place", async () => {
    expect(await events(file(`var fake = "fake";`, `typeof fake`, `value`))).toEqual([["undefined"]]);
  });
});

// https://github.com/oven-sh/bun/issues/51505
// `subject.ts` is linked to `dependency.ts` before `setup.ts` runs, so the factory is called at the mock call, above what `setup.ts` declares.
describe.concurrent("a factory in a file that a test imports reads what that file declares below the call", () => {
  const linked = {
    "dependency.ts": `
      (globalThis.events ??= []).push("load dependency");
      export const label = "real";
    `,
    "helper.ts": `export const override = (dep: { label: string }) => ({ label: dep.label + "-mock" });`,
    "subject.ts": `
      import "./setup";
      import { label } from "./dependency";
      export const read = () => label;
    `,
    "hoist.test.ts": `
      import { test } from "bun:test";
      import { read } from "./subject";
      test("print", () => console.log(JSON.stringify([read(), ...globalThis.events])));
    `,
  };
  const factory = `() => override({ label: "real" })`;
  const importActual = `vi.importActual<typeof import("./dependency")>("./dependency")`;
  // The importer gets the mock, and the module runs once.
  const mocked = [["real-mock", "load dependency"]];

  test.each([
    [
      "vi.mock() of vitest",
      `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", ${factory});`,
    ],
    [
      "vi.mock() of bun:test",
      `import { vi } from "bun:test"; import { override } from "./helper"; vi.mock("./dependency", ${factory});`,
    ],
    [
      "jest.mock()",
      `import { jest } from "bun:test"; import { override } from "./helper"; jest.mock("./dependency", ${factory});`,
    ],
    [
      "a chain of jest.mock()",
      `import { jest } from "bun:test"; import { override } from "./helper"; jest.mock("./dependency", ${factory}).mock("./other", () => ({ other: "mocked" }));`,
    ],
    ["the global vi", `import { override } from "./helper"; vi.mock("./dependency", ${factory});`],
    ["the global jest", `import { override } from "./helper"; jest.mock("./dependency", ${factory});`],
    [
      "an async factory after vi.importActual()",
      `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", async () => { const actual = await ${importActual}; return override(actual); });`,
    ],
    [
      "an awaited vi.mock() with an async factory after vi.importActual()",
      `import { vi } from "vitest"; import { override } from "./helper"; await vi.mock("./dependency", async () => { const actual = await ${importActual}; return override(actual); });`,
    ],
    [
      "an async factory before vi.importActual()",
      `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", async () => override(await ${importActual}));`,
    ],
    [
      "a factory before jest.requireActual()",
      `import { jest } from "bun:test"; import { override } from "./helper"; jest.mock("./dependency", () => override(jest.requireActual("./dependency")));`,
    ],
    [
      "an async factory before its first await",
      `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", async ${factory});`,
    ],
    [
      "a factory that vi.fn() made",
      `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", vi.fn(${factory}));`,
    ],
    [
      "a file that exports from the module",
      `import { vi } from "vitest"; import { override } from "./helper"; export { label } from "./dependency"; vi.mock("./dependency", ${factory});`,
    ],
    [
      "a later const",
      `import { vi } from "vitest"; vi.mock("./dependency", () => override({ label: "real" })); const override = (dep: { label: string }) => ({ label: dep.label + "-mock" });`,
    ],
  ])("%s", async (_, setup) => {
    expect(await events({ ...linked, "setup.ts": setup })).toEqual(mocked);
  });

  // Vitest calls the factory once, at the next import, and the importer reads the mock from its first line.
  test.each([
    ["a factory that throws", `() => { events.push("factory"); return override({ label: "real" }); }`],
    [
      "a factory that rejects",
      `async () => { events.push("factory"); const actual = await ${importActual}; return override(actual); }`,
    ],
  ])(
    "the factory is called a second time, and the importer reads the original while it loads: %s",
    async (_, counted) => {
      expect(
        await events({
          ...linked,
          "setup.ts": `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", ${counted});`,
          "subject.ts": `
            import "./setup";
            import { label } from "./dependency";
            events.push("subject: " + label);
            export const read = () => label;
          `,
        }),
      ).toEqual([["real-mock", "load dependency", "factory", "subject: real", "factory"]]);
    },
  );

  test("a factory that reads nothing below the call is called once, and the importer reads the mock while it loads", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";
          vi.mock("./dependency", () => { events.push("factory"); return { label: "real-mock" }; });
          export const unused = override;
        `,
        "subject.ts": `
          import "./setup";
          import { label } from "./dependency";
          events.push("subject: " + label);
          export const read = () => label;
        `,
      }),
    ).toEqual([["real-mock", "load dependency", "factory", "subject: real-mock"]]);
  });

  test("what jest.requireActual() returned in the second call stays the original", async () => {
    expect(
      await events({
        ...linked,
        "dependency.ts": `export const label = "real"; export const double = (x: number) => x * 2;`,
        "helper.ts": `export const defaults = { label: "real-mock" };`,
        "setup.ts": `
          import { jest } from "bun:test";
          import { defaults } from "./helper";
          jest.mock("./dependency", () => {
            const actual = jest.requireActual("./dependency");
            return { ...defaults, double: (x: number) => actual.double(x) + 1 };
          });
        `,
        "subject.ts": `
          import "./setup";
          import { label, double } from "./dependency";
          export const read = () => [label, double(2)];
        `,
        "hoist.test.ts": `
          import { test } from "bun:test";
          import { read } from "./subject";
          test("print", () => console.log(JSON.stringify(read())));
        `,
      }),
    ).toEqual([["real-mock", 5]]);
  });

  test("a factory that ends its own mock in the second call leaves the module as it is", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";
          vi.mock("./dependency", () => {
            const made = override({ label: "real" });
            vi.doUnmock("./dependency");
            return made;
          });
        `,
      }),
    ).toEqual([["real", "load dependency"]]);
  });

  test("the module waits for an import of its own, and is patched after its code has run", async () => {
    expect(
      await events({
        ...linked,
        "slow.ts": `await new Promise(resolve => (globalThis.release = resolve)); export const base = "real";`,
        "dependency.ts": `
          import { base } from "./slow";
          (globalThis.events ??= []).push("load dependency");
          export const label = base;
        `,
        "setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";
          vi.mock("./dependency", ${factory});
          release();
        `,
      }),
    ).toEqual(mocked);
  });

  // A factory that settles before those imports patches the module before they load. This one is called for the first of them.
  test("an async factory: what the file imports after the rejection is loaded with the mock", async () => {
    expect(
      await events({
        ...linked,
        "uses.ts": `import { label } from "./dependency"; export const captured = label;`,
        "setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";
          import { captured } from "./uses";
          vi.mock("./dependency", async () => { const actual = await ${importActual}; return override(actual); });
          export const seenByUses = captured;
        `,
        "subject.ts": `
          import { seenByUses } from "./setup";
          import { label } from "./dependency";
          export const read = () => [seenByUses, label];
        `,
        "hoist.test.ts": `
          import { test } from "bun:test";
          import { read } from "./subject";
          test("print", () => console.log(JSON.stringify(read())));
        `,
      }),
    ).toEqual([["real-mock", "real-mock"]]);
  });

  // The importers of the preload hold that namespace too. A factory that settles patches it for the test file, and so does one that rejects.
  test.each([
    ["a factory that throws keeps the mock of the preload", factory, "preload"],
    [
      "a factory that rejects patches it for the test file",
      `async () => { const actual = await ${importActual}; return override({ label: "real" }); }`,
      "real-mock",
    ],
  ])("a module that a preload has mocked: %s", async (_, overPreload, label) => {
    expect(
      await events(
        {
          ...linked,
          "preload.ts": `
            import { vi } from "bun:test";
            vi.mock("./dependency", () => ({ label: "preload" }));
            globalThis.held = await import("./dependency");
          `,
          "setup.ts": `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", ${overPreload});`,
          "hoist.test.ts": `
            import { test } from "bun:test";
            import { read } from "./subject";
            test("print", () => console.log(JSON.stringify([read(), held.label])));
          `,
          "later.test.ts": `
            import { test } from "bun:test";
            import { label } from "./dependency";
            test("print", () => console.log(JSON.stringify([label, held.label])));
          `,
        },
        ["--preload", "./preload.ts", "hoist.test.ts", "later.test.ts"],
      ),
    ).toEqual([
      [label, label],
      ["preload", "preload"],
    ]);
  });

  test("a factory that rejects over the patch of an earlier mock patches in place, and the end of the mocks restores the module", async () => {
    expect(
      await events(
        {
          ...linked,
          "first-setup.ts": `import { vi } from "vitest"; vi.mock("./dependency", () => ({ label: "first" }));`,
          "setup.ts": `
            import { vi } from "vitest";
            import { override } from "./helper";
            vi.mock("./dependency", async () => { await 0; return override({ label: "real" }); });
          `,
          "subject.ts": `
            import "./first-setup";
            import "./setup";
            import { label } from "./dependency";
            export const read = () => label;
          `,
          "hoist.test.ts": `
            import { test } from "bun:test";
            import { read } from "./subject";
            globalThis.read = read;
            test("print", () => console.log(JSON.stringify([read()])));
          `,
          "later.test.ts": `
            import { test } from "bun:test";
            import { label } from "./dependency";
            test("print", () => console.log(JSON.stringify([label, globalThis.read()])));
          `,
        },
        ["hoist.test.ts", "later.test.ts"],
      ),
    ).toEqual([["real-mock"], ["real", "real"]]);
  });

  test("a factory below an await of its file", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";
          await vi.mock("./other", async () => ({ other: "mocked" }));
          vi.mock("./dependency", ${factory});
        `,
        "subject.ts": `
          import "./setup";
          import { other } from "./other";
          import { label } from "./dependency";
          export const read = () => [other, label];
        `,
      }),
    ).toEqual([[["mocked", "real-mock"], "load other", "load dependency"]]);
  });

  // The second call has no module.exports to give to jest.requireActual().
  test("a CommonJS module is left as it is, and jest.requireActual() returns its exports", async () => {
    expect(
      await events({
        ...linked,
        "dependency.cjs": `module.exports = function double(x) { return x * 2; }; module.exports.label = "real";`,
        "helper.ts": `export const defaults = { label: "real-mock" };`,
        "setup.ts": `
          import { jest } from "bun:test";
          import { defaults } from "./helper";
          jest.mock("./dependency.cjs", () => {
            const actual = jest.requireActual("./dependency.cjs");
            (globalThis.events ??= []).push(typeof actual);
            return Object.assign((x: number) => actual(x) + 1, defaults);
          });
        `,
        "subject.ts": `
          import "./setup";
          import double from "./dependency.cjs";
          export const read = () => [double.label, double(2)];
        `,
      }),
    ).toEqual([[["real", 4], "function"]]);
  });

  test.each(isolationFlags)("the files of the issue: %j", async flags => {
    const { stderr, exitCode } = await run(
      {
        "dependency.ts": `export const label = "real";`,
        "helper.ts": `
          export function override(dep: typeof import("./dependency")) {
            return { label: dep.label + "-mock" };
          }
        `,
        "setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";

          vi.mock("./dependency", async () => {
            const actual = await vi.importActual<typeof import("./dependency")>("./dependency");
            return override(actual);
          });
        `,
        "subject.ts": `
          import "./setup";
          import { label } from "./dependency";
          export function read() { return label; }
        `,
        "indirect.test.ts": `
          import { expect, it } from "vitest";
          import { read } from "./subject";

          it("calls an imported helper", () => expect(read()).toBe("real-mock"));
        `,
        "mock.test.ts": `
          import { expect, it } from "vitest";
          import "./setup";
          import { label } from "./dependency";

          it("calls an imported helper", () => expect(label).toBe("real-mock"));
        `,
      },
      [...flags, "indirect.test.ts", "mock.test.ts"],
    );
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  test.each([
    ["bun:test", `import { test } from "bun:test";`],
    ["vitest, which runs its imports one at a time", `import { test } from "vitest"; import "./other";`],
  ])("a module that the test file imports is linked to both: %s", async (_, header) => {
    expect(
      await events({
        ...linked,
        "setup.ts": `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", ${factory});`,
        "both.ts": `import "./setup"; export { label } from "./dependency";`,
        "hoist.test.ts": `
          ${header}
          import { label } from "./both";
          test("print", () => console.log(JSON.stringify([label, ...globalThis.events.filter(event => event != "load other")])));
        `,
      }),
    ).toEqual(mocked);
  });

  test("two files that a module imports, each with a mock of a module that it imports", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", ${factory});`,
        "other-setup.ts": `
          import { vi } from "vitest";
          import { override } from "./helper";
          vi.mock("./other", () => ({ other: override({ label: "other" }).label }));
        `,
        "subject.ts": `
          import "./setup";
          import { label } from "./dependency";
          import "./other-setup";
          import { other } from "./other";
          export const read = () => [label, other];
        `,
      }),
    ).toEqual([[["real-mock", "other-mock"], "load dependency", "load other"]]);
  });

  test("a file with mocks of two modules, of which the first imports the second", async () => {
    expect(
      await events({
        ...linked,
        "dependency.ts": `
          import { other } from "./other";
          (globalThis.events ??= []).push("load dependency");
          export const label = "real";
          export const viaDependency = () => other;
        `,
        "setup.ts": `
          import { jest } from "bun:test";
          import { override } from "./helper";
          jest.mock("./dependency", ${factory});
          jest.mock("./other", () => ({ other: override({ label: "other" }).label }));
        `,
        "subject.ts": `
          import "./setup";
          import { label } from "./dependency";
          import { other } from "./other";
          export const read = () => [label, other];
        `,
      }),
    ).toEqual([[["real-mock", "other-mock"], "load other", "load dependency"]]);
  });

  test("a test file without a mock call imports the file and the module", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `import { vi } from "bun:test"; import { override } from "./helper"; vi.mock("./dependency", ${factory});`,
        "hoist.test.ts": `
          import { test } from "bun:test";
          import "./setup";
          import { label } from "./dependency";
          test("print", () => console.log(JSON.stringify([label, ...globalThis.events])));
        `,
      }),
    ).toEqual(mocked);
  });

  test("an import of the module below the call calls the factory, and the linked importer gets that mock", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `
          import { vi } from "bun:test";
          vi.mock("./dependency", () => { events.push("factory"); return { label: later }; });
          const later = String("real-mock");
          export const seenBySetup = (await import("./dependency")).label;
        `,
        "subject.ts": `
          import { seenBySetup } from "./setup";
          import { label } from "./dependency";
          export const read = () => [seenBySetup, label];
        `,
      }),
    ).toEqual([[["real-mock", "real-mock"], "load dependency", "factory", "factory"]]);
  });

  test("a module that the file imports below the call is loaded with the mock", async () => {
    expect(
      await events({
        ...linked,
        "uses.ts": `import { label } from "./dependency"; export const captured = label;`,
        "setup.ts": `
          import { vi } from "bun:test";
          import { override } from "./helper";
          import { captured } from "./uses";
          vi.mock("./dependency", ${factory});
          export const seenByUses = captured;
        `,
        "subject.ts": `
          import { seenByUses } from "./setup";
          import { label } from "./dependency";
          export const read = () => [seenByUses, label];
        `,
      }),
    ).toEqual([[["real-mock", "real-mock"], "load dependency"]]);
  });

  test("the end of the mock restores the module for the importer that was linked to it", async () => {
    expect(
      await events(
        {
          ...linked,
          "setup.ts": `import { vi } from "vitest"; import { override } from "./helper"; vi.mock("./dependency", ${factory});`,
          "hoist.test.ts": `
            import { test } from "bun:test";
            import { read } from "./subject";
            globalThis.read = read;
            test("print", () => console.log(JSON.stringify([read(), ...globalThis.events])));
          `,
          "later.test.ts": `
            import { test } from "bun:test";
            import { label } from "./dependency";
            test("print", () => console.log(JSON.stringify([globalThis.read(), label])));
          `,
        },
        ["hoist.test.ts", "later.test.ts"],
      ),
    ).toEqual([...mocked, ["real", "real"]]);
  });

  test("a factory that fails in the second call is reported", async () => {
    const { stderr, exitCode } = await run({
      ...linked,
      "setup.ts": `
        import { vi } from "vitest";
        import { override } from "./helper";
        vi.mock("./dependency", () => {
          override({ label: "real" });
          throw new Error("thrown in the second call");
        });
      `,
    });
    expect(stderr).toContain("error: thrown in the second call");
    expect(exitCode).toBe(1);
  });

  // No top-level code gives such a variable a value, so the factory is not called again.
  test("a variable of the factory itself", async () => {
    expect(
      await events({
        ...linked,
        "setup.ts": `
          import { vi } from "vitest";
          vi.mock("./dependency", () => {
            events.push("factory");
            const label = later;
            const later = "never";
            return { label };
          });
        `,
      }),
    ).toEqual([["real", "load dependency", "factory"]]);
  });

  test("an awaited vi.mock() in a test rejects with the error of its factory", async () => {
    expect(
      await events({
        ...linked,
        "hoist.test.ts": `
          import { test, vi } from "bun:test";
          import { label } from "./dependency";
          test("print", async () => {
            const caught = await vi
              .mock("./dependency", async () => { await 0; const made = { label: later }; const later = "never"; return made; })
              .then(() => "nothing", error => error.message.split("\\n")[0]);
            console.log(JSON.stringify([caught, label]));
          });
        `,
      }),
    ).toEqual([["Cannot access 'later' before initialization.", "real"]]);
  });

  // The factory is not called again. The loader reports what the top-level code threw.
  test.each([
    ["a factory that throws at the call", "", `() => ({ label: later })`],
    ["a factory that throws at the call, after an await", "await 0;", `() => ({ label: later })`],
    ["a factory that rejects", "", `async () => { await 0; return { label: later }; }`],
    ["a factory that rejects, after an await", "await 0;", `async () => { await 0; return { label: later }; }`],
  ])("top-level code that throws is the only error: %s", async (_, awaited, thrower) => {
    const { stderr, exitCode } = await run({
      ...linked,
      "setup.ts": `
        import { vi } from "vitest";
        vi.mock("./dependency", ${thrower});
        ${awaited}
        throw new Error("setup failed");
        const later = String("unreachable");
      `,
    });
    expect(stderr.match(/^\S*[Ee]rror: .*$/gm)).toEqual(["error: setup failed"]);
    expect(exitCode).toBe(1);
  });

  test.each([
    ["nothing to do", ""],
    ["a timer", "const timer = setInterval(() => {}, 10); afterAll(() => clearInterval(timer));"],
  ])(
    "top-level code that never ends does not hold the tests of a file that does not wait for it: the event loop has %s",
    async (_, work) => {
      expect(
        await events({
          ...linked,
          "setup.ts": `
            import { jest } from "bun:test";
            jest.mock("./dependency", () => ({ label: later }));
            globalThis.reached();
            await new Promise(() => {});
            const later = String("unreachable");
          `,
          "hoist.test.ts": `
            import { afterAll, test } from "bun:test";
            ${work}
            const reached = new Promise(resolve => (globalThis.reached = resolve));
            import("./subject");
            await reached;
            test("print", () => console.log(JSON.stringify(globalThis.events)));
          `,
        }),
      ).toEqual([["load dependency"]]);
    },
  );
});

describe.concurrent("errors", () => {
  test("a factory that runs during the imports cannot read a later const", async () => {
    const { stderr, exitCode } = await run({
      "hoist.test.ts": `
        import { test, vi } from "vitest";
        import { captured } from "./side";
        const later = { value: "mocked" };
        vi.mock("./mod", () => later);
        test("unreachable", () => { captured; });
      `,
    });
    expect(stderr).toContain("ReferenceError: Cannot access 'later' before initialization");
    expect(exitCode).toBe(1);
  });

  test.each(isolationFlags.flatMap(([flags]) => ["vi", "jest"].map(api => [api, flags] as const)))(
    "a %s.mock() factory can read a later const though an earlier file or a preload loaded the module: %j",
    async (api, flags) => {
      const { stderr, exitCode } = await run(
        {
          "preload.ts": `
            import { mock } from "bun:test";
            import "node:os";
            import "node:querystring";
            mock.module("node:querystring", () => ({ escape: () => "preload" }));
          `,
          "1.test.ts": `
            import { expect, test } from "bun:test";
            import { existsSync } from "node:fs";
            import { other } from "./other";
            import { captured } from "./side";
            test("loads them", () => expect([existsSync("/"), captured, other]).toEqual([true, "real", "other"]));
          `,
          "2.test.ts": `
            import { expect, test, ${api} } from "bun:test";
            const fn = ${api}.fn(() => "mock"), value = String("mock");
            ${api}.mock("node:fs", () => ({ statSync: fn }));
            ${api}.mock("node:os", async () => ({ hostname: fn }));
            ${api}.mock("node:querystring", () => ({ escape: fn }));
            ${api}.mock("./mod", () => ({ value }));
            ${api}.mock("./other", () => ({ other: "first" }));
            ${api}.mock("./other", () => ({ other: value }));
            test("gets the mocks", async () => {
              const [fs, os, querystring, side, other] = await Promise.all(
                ["node:fs", "node:os", "node:querystring", "./side", "./other"].map(name => import(name)),
              );
              expect([fs.statSync("/"), os.hostname(), querystring.escape(""), side.captured, other.other]).toEqual(Array(5).fill("mock"));
            });
          `,
          "3.test.ts": `
            import { expect, test } from "bun:test";
            import { existsSync } from "node:fs";
            import { hostname } from "node:os";
            import { escape } from "node:querystring";
            import { other } from "./other";
            import { captured } from "./side";
            test("gets what was there before", () =>
              expect([existsSync("/"), typeof hostname(), escape(""), captured, other]).toEqual([true, "string", "preload", "real", "other"]));
          `,
        },
        ["--preload", "./preload.ts", ...flags, "1.test.ts", "2.test.ts", "3.test.ts"],
      );
      expect(stderr).toContain(" 3 pass\n 0 fail\n");
      expect(exitCode).toBe(0);
    },
  );

  test("an import statement in a CommonJS file is still rejected", async () => {
    const { stderr, exitCode } = await run({
      "hoist.test.ts": `
        import { captured } from "./side";
        jest.mock("./mod", () => ({ value: "mocked" }));
        module.exports = captured;
      `,
    });
    expect(stderr).toContain("error: Cannot use import statement with CommonJS-only features");
    expect(exitCode).toBe(1);
  });

  test("two files that hoist and import each other are both named in the error", async () => {
    const { stderr, exitCode } = await run({
      "helper.ts": `
        import { shared } from "./hoist.test";
        vi.mock("./unrelated", () => ({}));
        export const helper = () => shared;
      `,
      "hoist.test.ts": `
        import { helper } from "./helper";
        vi.mock("./unrelated", () => ({}));
        export const shared = 1;
        test("unreachable", () => { helper(); });
      `,
    });
    expect(stderr).toMatch(/error: ".*hoist\.test\.ts" never finished loading/);
    expect(stderr).toMatch(/note: unsettled top-level await in ".*hoist\.test\.ts"/);
    expect(stderr).toMatch(/note: unsettled top-level await in ".*helper\.ts"/);
    expect(exitCode).toBe(1);
  });

  test("only one of two files that import each other hoists", async () => {
    expect(
      await events({
        "helper.ts": `
          import { shared } from "./hoist.test";
          export const helper = () => shared;
        `,
        "hoist.test.ts": `
          import { helper } from "./helper";
          vi.mock("./unrelated", () => ({}));
          export const shared = "shared";
          (globalThis.events ??= []).push(helper());
          ${print}
        `,
      }),
    ).toEqual([["shared"]]);
  });
});

describe.concurrent("source locations", () => {
  test("an error in a hoisted factory points at the original line", async () => {
    const { stderr, exitCode } = await run({
      "hoist.test.ts": [
        `import { test, vi } from "vitest";`,
        `import { captured } from "./side";`,
        `const padding = 1;`,
        `vi.mock("./mod", () => {`,
        `  throw new Error("from the factory");`,
        `});`,
        `test("unreachable", () => { captured; });`,
      ].join("\n"),
    });
    expect(stderr).toContain("error: from the factory");
    expect(stderr).toMatch(/at <anonymous> \(.*hoist\.test\.ts:5:13\)/);
    expect(exitCode).toBe(1);
  });

  test("an error after the moved statements points at the original line", async () => {
    const { stderr, exitCode } = await run({
      "hoist.test.ts": [
        `import { test, vi } from "vitest";`,
        `function thrower() { throw new Error("from the body"); }`,
        `import { captured } from "./side";`,
        `const hoisted = vi.hoisted(() => 1);`,
        `vi.mock("./mod", () => ({ value: "mocked" }));`,
        `test("throws", () => {`,
        `  captured; thrower();`,
        `});`,
      ].join("\n"),
    });
    expect(stderr).toMatch(/at thrower \(.*hoist\.test\.ts:2:53\)/);
    expect(stderr).toMatch(/at <anonymous> \(.*hoist\.test\.ts:7:13\)/);
    expect(exitCode).toBe(1);
  });

  test("a failed import after vi.mock() reports the same error as a static import", async () => {
    const { stderr, exitCode } = await run({
      "hoist.test.ts": [
        `import { test, vi } from "vitest";`,
        `vi.mock("./mod", () => ({ value: "mocked" }));`,
        ``,
        `import { missing } from "./does-not-exist";`,
        `test("unreachable", () => { missing; });`,
      ].join("\n"),
    });
    expect(stderr).toContain(`Cannot find module './does-not-exist' from '`);
    expect(exitCode).toBe(1);
  });

  test("toMatchInlineSnapshot writes to the original line", async () => {
    const source = (snapshots: string[]) =>
      [
        `import { test, expect, vi } from "vitest";`,
        `import { captured } from "./side";`,
        `const hoisted = vi.hoisted(() => {`,
        `  return "hoisted";`,
        `});`,
        `vi.mock("./mod", () => ({ value: "mocked" }));`,
        `import { other } from "./other";`,
        `test("snapshots", () => {`,
        `  expect(captured).toMatchInlineSnapshot(${snapshots[0]});`,
        `  expect([hoisted, other]).toMatchInlineSnapshot(${snapshots[1]});`,
        `});`,
        ``,
      ].join("\n");
    using dir = tempDir("mock-hoist-snapshot", { ...modules, "hoist.test.ts": source(["", ""]) });
    const { stderr, exitCode } = await runIn(String(dir), ["hoist.test.ts"], { CI: "false" });
    expect(stderr).toContain(" 0 fail");
    expect(readFileSync(join(String(dir), "hoist.test.ts"), "utf8")).toBe(
      source(['`"mocked"`', '`\n    [\n      "hoisted",\n      "other",\n    ]\n  `']),
    );
    expect(exitCode).toBe(0);
  });
});
