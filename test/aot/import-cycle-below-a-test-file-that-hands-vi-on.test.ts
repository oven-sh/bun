import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// Two files import each other, and one reads a function of the other while it runs. Where any file may be mocked, they may run again.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const ways: Record<string, string> = {
  "a call with vi": `const make = (v: typeof vi) => v.fn();\ntest("makes", () => make(vi));\n`,
  "an object with vi": `const tools = { vi };\ntest("makes", () => tools.vi.fn());\n`,
  "an export of vi": `export { vi };\n`,
  "vi.resetModules() and mocks of both": `test("mocks", () => {
  vi.resetModules();
  vi.doMock("./one.ts", () => ({}));
  vi.doMock("./two.ts", () => ({}));
});
`,
  "a setup file that exports vi": ``,
};

for (const [way, text] of Object.entries(ways)) {
  for (const first of ["one", "two"]) {
    test(`${way}, with an import of ${first}.ts`, async () => {
      const setup = way.startsWith("a setup file");
      using dir = tempDir("aot-cycle", {
        "package.json": "{}\n",
        "setup.ts": `import { vi } from "bun:test";\n${setup ? "export { vi };" : ""}\n`,
        "one.ts": `import { two } from "./two.ts";\nexport function one() { return 1 }\nexport const get = () => two;\n`,
        "two.ts": `import { one } from "./one.ts";\nexport const two = { one };\n`,
        "a.test.ts": `import { test, vi } from "bun:test";
import { ${first === "one" ? "get" : "two"} } from "./${first}.ts";
test("reads", () => console.log("HEARD", ${first === "one" ? "get()" : "two"}.one()));
${text}`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD 1"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}
