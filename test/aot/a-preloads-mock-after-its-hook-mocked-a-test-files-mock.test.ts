import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a file, a test file mocks or unmocks it, and a hook of the preload mocks it once more. The next test file begins with the preload's mock.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const loads = {
  "an import": [`import { atLoad, now } from "./service.ts";\n`, ""],
  "import()": ["", `const { atLoad, now } = await import("./service.ts"); `],
  "require()": ["", `const { atLoad, now } = require("./service.ts"); `],
} as const;

const calls = {
  mocks: `vi.mock("./api.ts", () => ({ word: () => "test file" }));\n`,
  unmocks: `vi.unmock("./api.ts");\n`,
};

for (const hook of ["beforeEach", "beforeAll"]) {
  for (const [load, [above, inside]] of Object.entries(loads)) {
    // `bun test` gives a module that the next file imports in its test what a beforeEach() of the preload mocked again.
    if (hook === "beforeEach" && load !== "an import") continue;
    test.each(Object.entries(calls))(`${hook}, ${load}, the test file %s`, async (what, call) => {
      const file = (name: string, mock: string) =>
        `import { test, vi } from "bun:test";\n${above}${mock}test("${name}", async () => { ${inside}console.log("HEARD", "${name}", atLoad, now()); });\n`;
      using dir = tempDir("aot-preload-hook-over-mock", {
        "package.json": "{}\n",
        "bunfig.toml": `[test]\npreload = ["./setup.ts"]\n`,
        "setup.ts": `import { ${hook}, mock, vi } from "bun:test";\nvi.mock("./api.ts", () => ({ word: () => "preload" }));\n${hook}(() => { mock.module("./api.ts", () => ({ word: () => "hook" })); });\n`,
        "api.ts": `export const word = () => "real";\n`,
        "service.ts": `import { word } from "./api.ts";\nexport const atLoad = word();\nexport const now = () => word();\n`,
        "a.test.ts": file("a", call),
        "b.test.ts": file("b", ""),
      });
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", "./a.test.ts", "./b.test.ts"], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", "./a.test.ts", "./b.test.ts"], String(dir), bunEnv),
      ]);
      const a = load === "an import" ? `HEARD a ${what === "mocks" ? "test file" : "real"} hook` : "HEARD a hook hook";
      const b = hook === "beforeEach" ? "HEARD b preload hook" : "HEARD b preload preload";
      expect(heardIn(plain.stdout)).toEqual([a, b]);
      expect(heardIn(compiled.stdout)).toEqual([a, b]);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
