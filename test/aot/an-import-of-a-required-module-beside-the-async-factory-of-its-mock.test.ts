import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// require() has loaded a CommonJS module, and a test mocks it with an async factory that runs on. bun test doesn't wait for the factory where the file that the factory is in makes the import: the factory may be waiting for the same. Any other file's import waits.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const factories = {
  imports: `async () => {\n    await import("node:events");\n    return { name: "mock" };\n  }`,
  "ends once the import has": `async () => {\n    await Promise.race([imported.promise, new Promise(resolve => setTimeout(resolve, 2000))]);\n    return { name: "mock" };\n  }`,
};
const imports: Record<string, [expression: string, heard: string]> = {
  "the test file imports it": [`import("./money.cjs")`, "real"],
  "a file that the test file has imported imports it": [`askMoney()`, "mock"],
  "a file that the test file has imported imports an importer": [`askShop()`, "mock"],
};

for (const [factory, body] of Object.entries(factories)) {
  for (const [importing, [expression, heard]] of Object.entries(imports)) {
    test.concurrent(`the factory ${factory}: ${importing}`, async () => {
      using dir = tempDir("aot-required-and-mocked", {
        "package.json": "{}\n",
        "money.cjs": `exports.name = "real";\n`,
        "shop.mjs": `import { name } from "./money.cjs";\nexport { name };\n`,
        "asker.mjs": `export const askMoney = () => import("./money.cjs");\nexport const askShop = () => import("./shop.mjs");\n`,
        "a.test.mjs": `import { mock, test } from "bun:test";
import { createRequire } from "node:module";
import { askMoney, askShop } from "./asker.mjs";
test("a", async () => {
  createRequire(import.meta.url)("./money.cjs");
  const imported = Promise.withResolvers();
  mock.module("./money.cjs", ${body});
  const { name } = await ${expression};
  imported.resolve();
  console.log("HEARD", name);
});
`,
      });
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", "./a.test.mjs"], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", "./a.test.mjs"], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual([`HEARD ${heard}`]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(plain.exitCode);
    });
  }
}
