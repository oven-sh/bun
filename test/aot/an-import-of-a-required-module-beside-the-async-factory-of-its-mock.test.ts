import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// require() has loaded a CommonJS module, and a test mocks it with an async factory. An import while the factory runs gets what bun test gives it.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const factories = {
  "that imports": `async () => {\n    await import("node:events");\n    return { name: "mock" };\n  }`,
  "that takes a while": `async () => {\n    await new Promise(resolve => setTimeout(resolve, 5));\n    return { name: "mock" };\n  }`,
};
const reads = {
  "import()": `(await import("./money.cjs")).name`,
  "import() of an importer": `(await import("./shop.mjs")).name`,
};

for (const [factory, body] of Object.entries(factories)) {
  for (const [read, expression] of Object.entries(reads)) {
    for (const [place, requirer] of Object.entries({ "the test file": "b", "an earlier test file": "a" })) {
      test(`a factory ${factory}, ${read}, required by ${place}`, async () => {
        const file = (name: string, text: string) =>
          `import { mock, test } from "bun:test";\nimport { createRequire } from "node:module";\n${name === requirer ? `createRequire(import.meta.url)("./money.cjs");\n` : ""}test("${name}", async () => {\n  ${text}\n});\n`;
        using dir = tempDir("aot-required-and-mocked", {
          "package.json": "{}\n",
          "money.cjs": `exports.name = "real";\n`,
          "shop.mjs": `import { name } from "./money.cjs";\nexport { name };\n`,
          "a.test.mjs": file("a", ""),
          "b.test.mjs": file("b", `mock.module("./money.cjs", ${body});\n  console.log("HEARD", ${expression});`),
        });
        const args = ["./a.test.mjs", "./b.test.mjs"];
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
