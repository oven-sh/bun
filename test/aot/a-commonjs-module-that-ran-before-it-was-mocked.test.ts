import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

async function expectSame(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-commonjs-mock", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(heardIn(plain.stdout).length).toBeGreaterThan(0);
  expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
  expect(compiled.exitCode).toBe(plain.exitCode);
}

// An import runs the CommonJS module that it leads to ahead of the factory. What that module require()s has run already, and is mocked.
describe("a require() ahead of the factory", () => {
  const loads = {
    "import()": `console.log("HEARD", (await import("./old.cjs")).old());`,
    "vi.importActual()": `console.log("HEARD", (await vi.importActual<any>("./old.cjs")).old());`,
  };
  const factories = {
    "importActual()": `async () => ({ ...(await vi.importActual<any>("./old.cjs")), old: () => "mocked", default: { old: () => "mocked default" } })`,
    "no original": `async () => ({ old: () => "mocked", default: { old: () => "mocked default" } })`,
  };
  for (const [load, statement] of Object.entries(loads)) {
    for (const [factory, text] of Object.entries(factories)) {
      test(`${load}, a factory with ${factory}`, () =>
        expectSame(
          {
            "old.cjs": `module.exports = { old: () => "old", more: 1 };\n`,
            "legacy.cjs": `const it = require("./old.cjs");\nexports.legacy = () => it.old() + " legacy";\n`,
            "user.ts": `import { legacy } from "./legacy.cjs";\nimport old from "./old.cjs";\nexport const read = () => legacy() + " " + old.old();\n`,
            "a.test.ts": `import { test, vi } from "bun:test";
test("loads", async () => {
  ${statement}
  vi.doMock("./old.cjs", ${text});
});
test("reads", async () => {
  console.log("HEARD", (await import("./user.ts")).read());
});
`,
          },
          ["./a.test.ts"],
        ));
    }
  }
});
