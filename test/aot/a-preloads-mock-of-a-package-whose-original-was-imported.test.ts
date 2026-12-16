import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a package. One test file takes the original with importActual(), and the next mocks the package again. The third begins with what bun test leaves under the package's name.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const uses = {
  "importActual()": `await vi.importActual("money");`,
  "requireActual()": `jest.requireActual("money");`,
};
const mocks = {
  "vi.mock()": `vi.mock("money", () => ({ show: () => "b", name: () => "b" }));\ntest("b", () => {});`,
  "vi.doMock(), then import()": `test("b", async () => {\n  vi.doMock("money", () => ({ show: () => "b", name: () => "b" }));\n  await import("money");\n});`,
};
const reads = {
  "import()": `console.log("HEARD", (await import("money")).show());`,
  "import() of an importer": `console.log("HEARD", (await import("./shop.ts")).price());`,
  "require() of an importer": `console.log("HEARD", require("./shop.ts").price());`,
};

for (const [use, inFirst] of Object.entries(uses)) {
  for (const [mock, inSecond] of Object.entries(mocks)) {
    for (const [read, inThird] of Object.entries(reads)) {
      test(`${use}, ${mock}, ${read}`, async () => {
        using dir = tempDir("aot-package-original", {
          "package.json": "{}\n",
          "node_modules/money/package.json": `{ "name": "money", "version": "1.0.0", "main": "index.js", "type": "module" }`,
          "node_modules/money/index.js": `export const show = () => "real";\nexport const name = () => "real";\n`,
          "shop.ts": `import { show } from "money";\nexport const price = () => show();\n`,
          "setup.ts": `import { vi } from "bun:test";\nvi.mock("money", () => ({ show: () => "preload", name: () => "preload" }));\n`,
          "a.test.ts": `import { jest, test, vi } from "bun:test";\ntest("a", async () => {\n  ${inFirst}\n});\n`,
          "b.test.ts": `import { test, vi } from "bun:test";\n${inSecond}\n`,
          "c.test.ts": `import { test } from "bun:test";\ntest("c", async () => {\n  ${inThird}\n});\n`,
        });
        const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts", "./c.test.ts"];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), "test", ...args], String(dir), bunEnv),
          run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
        ]);
        expect(heardIn(plain.stdout).length).toBe(1);
        expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
        expect(compiled.exitCode).toBe(plain.exitCode);
      });
    }
  }
}
