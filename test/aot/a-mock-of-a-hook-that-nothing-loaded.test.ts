import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a module, a test file mocks it again, and a hook of the preload mocks it after each test. The next test file begins with the mock of the preload.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const mocksOfPreload = {
  "a mock with the original in it": `mock.module("./clock.ts", () => ({ ...jest.requireActual("./clock.ts"), hour: () => "noon" }));`,
  "a mock": `mock.module("./clock.ts", () => ({ hour: () => "noon" }));`,
  "an async mock": `vi.mock("./clock.ts", async () => ({ ...(await vi.importActual<any>("./clock.ts")), hour: () => "noon" }));`,
};
const mocksOfHook = {
  "a hook that automocks": `vi.doMock("./clock.ts");`,
  "a hook with a factory": `vi.doMock("./clock.ts", () => ({ hour: () => "five" }));`,
};
const reads = {
  "a test file that loads an importer": `console.log("HEARD", "a", require("./tower.ts").strike());`,
  "a test file that loads nothing": ``,
};

for (const [ofPreload, preload] of Object.entries(mocksOfPreload)) {
  for (const [ofHook, hook] of Object.entries(mocksOfHook)) {
    for (const [read, statement] of Object.entries(reads)) {
      test(`${ofPreload}, ${ofHook}, ${read}`, async () => {
        using dir = tempDir("aot-hook-mock", {
          "package.json": "{}\n",
          "clock.ts": `export const hour = () => "one";\n`,
          "tower.ts": `import { hour } from "./clock.ts";\nexport const strike = () => "the tower strikes " + hour();\n`,
          "setup.ts": `import { afterEach, jest, mock, vi } from "bun:test";\n${preload}\nafterEach(() => {\n  ${hook}\n});\n`,
          "warm.ts": `import { strike } from "./tower.ts";\nconsole.log("HEARD", "preload", strike());\n`,
          "a.test.ts": `import { test, vi } from "bun:test";\nvi.mock("./clock.ts", () => ({ hour: () => "three" }));\ntest("a", () => {\n  ${statement}\n});\n`,
          "b.test.ts": `import { test } from "bun:test";\ntest("b", () => {\n  console.log("HEARD", "b", require("./clock.ts").hour());\n});\n`,
        });
        const args = ["--preload", "./setup.ts", "--preload", "./warm.ts", "./a.test.ts", "./b.test.ts"];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), "test", ...args], String(dir), bunEnv),
          run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
        ]);
        expect(heardIn(plain.stdout)).toContain("HEARD b noon");
        expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
        expect(compiled.exitCode).toBe(plain.exitCode);
      });
    }
  }
}
