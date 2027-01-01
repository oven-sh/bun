import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload runs a CommonJS module and mocks it. The async factory is still pending when the test file is loaded. What imports the module sees the mock alone.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const factories = {
  "a factory that imports": `async () => { await import("node:events"); return { name: "mock" }; }`,
  "a factory that sleeps": `async () => { await Bun.sleep(2); return { name: "mock" }; }`,
  "a factory": `() => ({ name: "mock" })`,
};
const mocks = {
  "mock.module()": (factory: string) => `mock.module("./config.cjs", ${factory});`,
  "mock.module(), then import()": (factory: string) =>
    `mock.module("./config.cjs", ${factory});\nawait import("./config.cjs");`,
};
const tests = {
  "a test file that imports it": `import * as config from "./config.cjs";\ntest("t", () => console.log("HEARD", config.name, config.port, Object.keys(config).join()));`,
  "a test file that imports what imports it": `import { read } from "./reader.mjs";\ntest("t", () => console.log("HEARD", read()));`,
};

for (const [factoryName, factory] of Object.entries(factories)) {
  for (const [mockName, mock] of Object.entries(mocks)) {
    for (const [testName, text] of Object.entries(tests)) {
      test(`${factoryName}, ${mockName}, ${testName}`, async () => {
        using dir = tempDir("aot-late-mock", {
          "package.json": "{}\n",
          "config.cjs": `exports.name = "real";\nexports.port = 1;\n`,
          "reader.mjs": `import * as config from "./config.cjs";\nexport const read = () => [config.name, config.port, Object.keys(config).join()].join(" ");\n`,
          "setup.mjs": `import { createRequire } from "node:module";\nimport { mock } from "bun:test";\ncreateRequire(import.meta.url)("./config.cjs");\n${mock(factory)}\n`,
          "a.test.mjs": `import { test } from "bun:test";\n${text}\n`,
        });
        const args = ["--preload", "./setup.mjs", "./a.test.mjs"];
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
