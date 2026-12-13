import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload or a test file loads a module that imports a CommonJS one, and a hook of the preload mocks the CommonJS one before each test.
// A test mocks it as well: the module that imported it goes on reading the hook's mock.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const library = `exports.name = "real";\nexports.rest = "rest";\n`;
const files = { "library.cjs": library };
const specifier = "./library.cjs";

for (const [hook, takesOriginal] of [
  ["beforeEach", false],
  ["beforeEach", true],
  ["beforeAll", false],
  ["beforeAll", true],
] as const) {
  for (const loadedBy of ["the preload", "a test file"]) {
    test(`${hook}() mocks a file that ${loadedBy} loaded${takesOriginal ? ", and a test through its original" : ""}`, async () => {
      const mock = (name: string) => `vi.doMock("${specifier}", () => ({ name: "${name}", rest: "rest of ${name}" }));`;
      using dir = tempDir("aot-hook-mock", {
        "package.json": "{}\n",
        ...files,
        "app.ts": `import { name, rest } from "${specifier}";\nexport const read = () => name + ", " + rest;\n`,
        "setup.ts": `import { ${hook}, vi } from "bun:test";\n${loadedBy === "the preload" ? `import "./app.ts";\n` : ""}${hook}(() => {\n  ${mock("hook")}\n});\n`,
        "a.test.ts": `import { test } from "bun:test";
import { read } from "./app.ts";
test("reads", () => console.log("HEARD a", read()));
`,
        "b.test.ts": `import { test, vi } from "bun:test";
import { read } from "./app.ts";
test("mocks", () => {
  ${takesOriginal ? `vi.doMock("${specifier}", async () => ({ ...(await vi.importActual("${specifier}")), name: "test" }));` : mock("test")}
  console.log("HEARD b", read());
});
test("reads", () => console.log("HEARD b again", read()));
`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(
        ["HEARD a", "HEARD b", "HEARD b again"].map(each => `${each} hook, rest of hook`),
      );
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}

for (const api of ["vi", "jest"]) {
  test(`vi.importActual() after ${api}.resetModules() runs a file again that a hook and a test mock`, async () => {
    using dir = tempDir("aot-hook-mock-reset", {
      "package.json": "{}\n",
      "library.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1;\nconst run = globalThis.runs;\nexports.read = () => "run " + run;\n`,
      "setup.ts": `import { beforeEach, vi } from "bun:test";
require("./library.cjs");
beforeEach(() => {
  vi.doMock("./library.cjs", () => ({ read: () => "hook" }));
});
`,
      "a.test.ts": `import { jest, test, vi } from "bun:test";
test("resets", async () => {
  vi.doMock("./library.cjs", () => ({ read: () => "test" }));
  ${api}.resetModules();
  console.log("HEARD a", (await vi.importActual("./library.cjs")).read());
});
`,
      "b.test.ts": `import { test, vi } from "bun:test";
test("reads", async () => console.log("HEARD b", (await vi.importActual("./library.cjs")).read()));
`,
    });
    const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
    const [plain, compiled] = await Promise.all([
      run([bunExe(), "test", ...args], String(dir), bunEnv),
      run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
    ]);
    expect(heardIn(plain.stdout)).toEqual(["HEARD a run 2", "HEARD b run 1"]);
    expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
    expect(compiled.exitCode).toBe(0);
  });
}
