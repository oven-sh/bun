import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a package. A test file loads what imports it, resets the modules and loads it again.
// The next test file mocks the package too: what imports it gets that mock.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const mocks = {
  "vi.mock()": `vi.mock("tides", () => ({ moon: "test" }));\ntest("b", async () => {`,
  "vi.doMock()": `test("b", async () => {\n  vi.doMock("tides", () => ({ moon: "test" }));`,
};

for (const reset of ["vi.resetModules()", "jest.resetModules()"]) {
  for (const [mock, start] of Object.entries(mocks)) {
    test(`${mock} after ${reset} in an earlier test file`, async () => {
      using dir = tempDir("aot-mock-after-reset", {
        "package.json": "{}\n",
        "node_modules/tides/package.json": JSON.stringify({
          name: "tides",
          version: "1.0.0",
          type: "module",
          main: "index.js",
        }),
        "node_modules/tides/index.js": `export const moon = "real";\n`,
        "harbor.ts": `import { moon } from "tides";\nexport const report = () => moon;\n`,
        "setup.ts": `import { vi } from "bun:test";\nvi.mock("tides", () => ({ moon: "preload" }));\n`,
        "a.test.ts": `import { jest, test, vi } from "bun:test";
test("a", async () => {
  console.log("HEARD", (await import("./harbor.ts")).report());
  ${reset};
  console.log("HEARD", (await import("./harbor.ts")).report());
});
`,
        "b.test.ts": `import { test, vi } from "bun:test";
${start}
  console.log("HEARD", (await import("./harbor.ts")).report());
});
`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD preload", "HEARD preload", "HEARD test"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}
