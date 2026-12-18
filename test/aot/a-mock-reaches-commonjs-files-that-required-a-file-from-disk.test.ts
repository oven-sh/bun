import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

async function expectSame(files: Record<string, string>, names: string[], heard: string[]) {
  using dir = tempDir("aot-mock-of-a-file-from-disk", { "package.json": "{}\n", ...files });
  const runs = await Promise.all(
    [[], ["--aot"], ["--aot", "--isolate"]].map(args =>
      run([bunExe(), "test", ...args, ...names], String(dir), bunEnv),
    ),
  );
  expect(runs.map(({ stdout }) => heardIn(stdout))).toEqual([heard, heard, heard]);
  expect(runs.map(({ exitCode }) => exitCode)).toEqual([0, 0, 0]);
}

const modules = {
  "leaf.cjs": `module.exports = { leaf: () => "real" };\n`,
  "lib.cjs": `const leaf = require("./leaf.cjs");\nexports.read = () => leaf.leaf();\n`,
  "above.cjs": `const lib = require("./lib.cjs");\nexports.read = () => lib.read();\n`,
  // It has the leaf run as compiled code before the first test.
  "linked.ts": `import { leaf } from "./leaf.cjs";\nexport const read = () => leaf();\n`,
};
const reads = (lib: string) => `console.log("HEARD", (await import("./${lib}")).read());`;
const resets = (how: string, lib = "lib.cjs") =>
  `import { test, vi } from "bun:test";\nimport "./linked.ts";\ntest("first", async () => {\n  ${how}\n  ${reads(lib)}\n});\n`;
const mocks = (call: string, lib = "lib.cjs", leaf = "leaf.cjs") =>
  `import { jest, mock, test, vi } from "bun:test";\n${call}("./${leaf}", () => ({ leaf: () => "mocked" }));\ntest("second", async () => {\n  ${reads(lib)}\n});\n`;
const last = (lib = "lib.cjs") =>
  `import { test } from "bun:test";\ntest("third", async () => {\n  ${reads(lib)}\n});\n`;

const names = ["./a.test.ts", "./b.test.ts", "./c.test.ts"];
const heard = ["HEARD real", "HEARD mocked", "HEARD real"];

for (const call of ["mock.module", "vi.mock", "jest.mock"]) {
  test(`${call}() after vi.resetModules() in an earlier test file`, () =>
    expectSame(
      { ...modules, "a.test.ts": resets("vi.resetModules();"), "b.test.ts": mocks(call), "c.test.ts": last() },
      names,
      heard,
    ));
}

test("mock.module() after an earlier test file deleted the entries of require.cache", () =>
  expectSame(
    {
      ...modules,
      "a.test.ts": resets(
        `for (const name of ["./leaf.cjs", "./lib.cjs"]) delete require.cache[require.resolve(name)];`,
      ),
      "b.test.ts": mocks("mock.module"),
      "c.test.ts": last(),
    },
    names,
    heard,
  ));

test("a file between the test and the one that requires the mocked file", () =>
  expectSame(
    {
      ...modules,
      "a.test.ts": resets("vi.resetModules();", "above.cjs"),
      "b.test.ts": mocks("mock.module", "above.cjs"),
      "c.test.ts": last("above.cjs"),
    },
    names,
    heard,
  ));

test("a mocked file that an earlier test file wrote", () =>
  expectSame(
    {
      "lib.cjs": `const name = "./written" + ".cjs";\nconst leaf = require(name);\nexports.read = () => leaf.leaf();\n`,
      "a.test.ts": `import { test } from "bun:test";\nimport { writeFileSync } from "node:fs";\ntest("first", async () => {\n  writeFileSync(import.meta.dirname + "/written.cjs", ${JSON.stringify(modules["leaf.cjs"])});\n  ${reads("lib.cjs")}\n});\n`,
      "b.test.ts": mocks("mock.module", "lib.cjs", "written.cjs"),
      "c.test.ts": last(),
    },
    names,
    heard,
  ));

const typescriptLeaf = `export const leaf = () => "real";\n`;
for (const [kind, leaf, content] of [
  ["CommonJS", "leaf.cjs", modules["leaf.cjs"]],
  ["ES", "leaf.ts", typescriptLeaf],
]) {
  test(`the mock of ${kind} code from disk ends with its test file`, () =>
    expectSame(
      {
        [leaf]: content,
        "lib.cjs": `const leaf = require("./${leaf}");\nexports.read = () => leaf.leaf();\n`,
        "a.test.ts": `import { test, vi } from "bun:test";\nimport { leaf } from "./${leaf}";\ntest("first", () => {\n  console.log("HEARD", leaf());\n  vi.resetModules();\n});\n`,
        "b.test.ts": mocks("vi.mock", "lib.cjs", leaf),
        "c.test.ts": last(),
      },
      names,
      heard,
    ));
}

// The module object of a file names only the one that required it first.
const requirers = ["one.cjs", "two.cjs", "three.cjs"];
const readsAll = `console.log("HEARD", ${requirers.map(name => `(await import("./${name}")).read()`).join(", ")});`;
const allHeard = ["HEARD real real real", "HEARD mocked mocked mocked", "HEARD real real real"];
for (const [name, required, first] of [
  ["that left the program", `"./leaf.cjs"`, `vi.resetModules();`],
  [
    "that an earlier test file wrote",
    `"./written" + ".cjs"`,
    `(await import("node:fs")).writeFileSync(import.meta.dirname + "/written.cjs", ${JSON.stringify(modules["leaf.cjs"])});`,
  ],
]) {
  test(`every file that requires a mocked file ${name}`, () =>
    expectSame(
      {
        ...modules,
        ...Object.fromEntries(
          requirers.map(it => [it, `const leaf = require(${required});\nexports.read = () => leaf.leaf();\n`]),
        ),
        "a.test.ts": `import { test, vi } from "bun:test";\nimport "./linked.ts";\ntest("first", async () => {\n  ${first}\n  ${readsAll}\n});\n`,
        "b.test.ts": `import { mock, test } from "bun:test";\nmock.module(${required}, () => ({ leaf: () => "mocked" }));\ntest("second", async () => {\n  ${readsAll}\n});\n`,
        "c.test.ts": `import { test } from "bun:test";\ntest("third", async () => {\n  ${readsAll}\n});\n`,
      },
      names,
      allHeard,
    ));
}

test("a mock keeps what its own test file loaded before it", () =>
  expectSame(
    {
      ...modules,
      "a.test.ts": `import { mock, test, vi } from "bun:test";\nimport "./linked.ts";\ntest("first", async () => {\n  vi.resetModules();\n  ${reads("lib.cjs")}\n  mock.module("./leaf.cjs", () => ({ leaf: () => "mocked" }));\n  ${reads("lib.cjs")}\n});\n`,
      "c.test.ts": last(),
    },
    ["./a.test.ts", "./c.test.ts"],
    ["HEARD real", "HEARD real", "HEARD real"],
  ));
