import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a CommonJS package with an async factory. A test file requires the package, which calls no async factory, and the next one mocks it again. import() in the third calls the factory of the preload, and require() gets the original.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const uses = {
  "require()": `require("money").show(1);`,
  "a spy": `spyOn(require("money"), "show");`,
};
const mocks = {
  "a factory": `() => ({ show: () => "b" })`,
  "an async factory with the original": `async () => ({ ...(await vi.importActual<any>("money")), show: () => "b" })`,
};
const reads = {
  "import()": `console.log("HEARD", (await import("money")).show(3));`,
  "require()": `console.log("HEARD", require("money").show(3));`,
  "import(), then require()": `console.log("HEARD", (await import("money")).show(3), require("money").show(3));`,
};

for (const [use, inFirst] of Object.entries(uses)) {
  for (const [mock, factory] of Object.entries(mocks)) {
    for (const [read, statement] of Object.entries(reads)) {
      test(`${use}, ${mock}, ${read}`, async () => {
        using dir = tempDir("aot-required-package", {
          "package.json": "{}\n",
          "node_modules/money/package.json": `{ "name": "money", "version": "1.0.0", "main": "index.js" }`,
          "node_modules/money/index.js": `exports.show = x => "$" + x;\n`,
          "setup.ts": `import { vi } from "bun:test";\nvi.mock("money", async () => ({ ...(await vi.importActual<any>("money")), show: () => "preload" }));\n`,
          "a.test.ts": `import { spyOn, test } from "bun:test";\ntest("a", () => {\n  ${inFirst}\n});\n`,
          "b.test.ts": `import { test, vi } from "bun:test";\ntest("b", () => {\n  vi.doMock("money", ${factory});\n});\n`,
          "c.test.ts": `import { test } from "bun:test";\ntest("c", async () => {\n  ${statement}\n});\n`,
        });
        const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts", "./c.test.ts"];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), "test", ...args], String(dir), bunEnv),
          run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
        ]);
        expect(heardIn(plain.stdout).length).toBeGreaterThan(0);
        expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
        expect(compiled.exitCode).toBe(plain.exitCode);
      });
    }
  }
}
