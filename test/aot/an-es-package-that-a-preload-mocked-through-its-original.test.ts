import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks an ES package with the package's own exports and some others, and imports it.
// A test file mocks it the same way: the names that it doesn't replace are the package's own.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const imports = {
  "vi.importActual()": `async () => ({ ...(await vi.importActual("tides")), moon: "test" })`,
  "importOriginal()": `async importOriginal => ({ ...(await importOriginal()), moon: "test" })`,
  "jest.requireActual()": `() => ({ ...jest.requireActual("tides"), moon: "test" })`,
};

for (const mock of ["vi.mock", "vi.doMock"]) {
  for (const [original, factory] of Object.entries(imports)) {
    test(`${mock}() with ${original} in a test file`, async () => {
      const call = `${mock}("tides", ${factory});`;
      using dir = tempDir("aot-mock-of-package", {
        "package.json": "{}\n",
        "node_modules/tides/package.json": JSON.stringify({
          name: "tides",
          version: "1.0.0",
          type: "module",
          main: "index.js",
        }),
        "node_modules/tides/index.js": `export const flood = "flood";\nexport const ebb = () => "ebb";\nexport const moon = "real";\n`,
        "harbor.ts": `import { ebb, flood, moon } from "tides";\nexport const report = () => [moon, flood, ebb()].join(", ");\n`,
        "setup.ts": `import { jest, vi } from "bun:test";
vi.mock("tides", () => ({ ...jest.requireActual("tides"), moon: "preload" }));
await import("tides");
`,
        "a.test.ts": `import { jest, test, vi } from "bun:test";
${mock === "vi.mock" ? call : ""}
test("reads the package", async () => {
  ${mock === "vi.mock" ? "" : call}
  console.log("HEARD", (await import("./harbor.ts")).report());
});
`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD test, flood, ebb"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}
