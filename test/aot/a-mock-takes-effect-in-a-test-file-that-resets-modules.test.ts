import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

async function expectSame(files: Record<string, string>, args: string[], heard: string[]) {
  using dir = tempDir("aot-mock-beside-reset-modules", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(heardIn(plain.stdout)).toEqual(heard);
  expect(heardIn(compiled.stdout)).toEqual(heard);
  expect(compiled.exitCode).toBe(plain.exitCode);
}

const typescript = {
  "leaf.ts": `export const leaf = "real";\n`,
  "lib.ts": `import { leaf } from "./leaf";\nexport const below = leaf;\nexport const read = () => leaf;\n`,
};
const commonjs = {
  "leaf.ts": `exports.leaf = "real";\n`,
  "lib.ts": `exports.below = require("./leaf").leaf;\nexports.read = () => require("./leaf").leaf;\n`,
};
const first = `import { test } from "bun:test";\nimport { below } from "./lib";\ntest("first", () => console.log("HEARD", below));\n`;
const imports = `import { beforeEach, jest, test, vi } from "bun:test";\nimport { below, read } from "./lib";\n`;
const reads = `test("reads", () => console.log("HEARD", below, read()));\n`;
const jestMock = `jest.mock("./leaf", () => ({ leaf: "mocked" }));\n`;
const resetBefore = `beforeEach(() => void jest.resetModules());\n`;

const bodies: Record<string, string> = {
  "jest.resetModules() before each test": jestMock + resetBefore + reads,
  "vi.resetModules() before each test": `vi.mock("./leaf", () => ({ leaf: "mocked" }));\nbeforeEach(() => void vi.resetModules());\n${reads}`,
  "a reset that is never called": `${jestMock}${reads}test("other", () => {\n  if (globalThis.never) jest.resetModules();\n});\n`,
  "a factory that keeps the original": `vi.mock("./leaf", async original => ({ ...(await original()), leaf: "mocked" }));\n${resetBefore}${reads}`,
  "vi.hoisted()": `const made = vi.hoisted(() => ({ leaf: "mocked" }));\nvi.mock("./leaf", () => made);\n${resetBefore}${reads}`,
};

for (const [kind, modules] of Object.entries({ "ES modules": typescript, "CommonJS": commonjs })) {
  for (const [name, body] of Object.entries(bodies)) {
    if (kind === "CommonJS" && name === "a factory that keeps the original") continue;
    test(`${kind}, ${name}`, () =>
      expectSame(
        { ...modules, "a.test.ts": first, "b.test.ts": imports + body, "c.test.ts": first },
        ["./a.test.ts", "./b.test.ts", "./c.test.ts"],
        ["HEARD real", "HEARD mocked mocked", "HEARD real"],
      ));
  }

  test(`${kind}, the file with the mock first`, () =>
    expectSame(
      { ...modules, "a.test.ts": imports + jestMock + resetBefore + reads, "b.test.ts": first },
      ["./a.test.ts", "./b.test.ts"],
      ["HEARD mocked mocked", "HEARD real"],
    ));

  test(`${kind}, a preload that resets`, () =>
    expectSame(
      {
        ...modules,
        "setup.ts": `import { beforeEach, jest } from "bun:test";\nbeforeEach(() => void jest.resetModules());\n`,
        "a.test.ts": first,
        "b.test.ts": imports + jestMock + reads,
      },
      ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"],
      ["HEARD real", "HEARD mocked mocked"],
    ));
}

test("a module that the test loads again after the reset", () =>
  expectSame(
    {
      ...typescript,
      "a.test.ts": first,
      "b.test.ts": `${imports}${jestMock}test("reads", async () => {
  jest.resetModules();
  const again = await import("./lib");
  console.log("HEARD", below, again.below, require("./lib").below, again.read === read);
});\n`,
    },
    ["./a.test.ts", "./b.test.ts"],
    ["HEARD real", "HEARD mocked mocked mocked false"],
  ));
