import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a module and loads what imports it. A test file mocks the module again. What was loaded keeps the mock of the preload, and the factory of the test file waits for an import of the module itself.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const factories = {
  "an async factory that imports the original": `async () => { console.log("HEARD factory"); return { ...(await vi.importActual<any>("./config.ts")), mode: () => "test" }; }`,
  "an async factory": `async () => { console.log("HEARD factory"); return { mode: () => "test", port: () => 2 }; }`,
  "a factory": `() => { console.log("HEARD factory"); return { mode: () => "test", port: () => 2 }; }`,
};
const reads = {
  "require()": `console.log("HEARD", require("./http.ts").read());`,
  "require() of a file above": `console.log("HEARD", require("./above.ts").above());`,
  "import()": `console.log("HEARD", (await import("./http.ts")).read());`,
  "import(), then require()": `console.log("HEARD", (await import("./http.ts")).read(), require("./http.ts").read());`,
  "import() of the module itself": `console.log("HEARD", (await import("./config.ts")).mode());`,
};

for (const [factory, text] of Object.entries(factories)) {
  for (const [read, statement] of Object.entries(reads)) {
    test(`${factory}, ${read}`, async () => {
      using dir = tempDir("aot-preload-mock", {
        "package.json": "{}\n",
        "config.ts": `export const mode = () => "real";\nexport const port = () => 1;\n`,
        "http.ts": `import { mode, port } from "./config.ts";\nexport const read = () => mode() + port();\n`,
        "above.ts": `import { read } from "./http.ts";\nexport const above = () => "above " + read();\n`,
        "setup.ts": `import { vi } from "bun:test";\nvi.mock("./config.ts", () => ({ mode: () => "preload", port: () => 0 }));\nawait import("./above.ts");\n`,
        "a.test.ts": `import { test, vi } from "bun:test";\nvi.mock("./config.ts", ${text});\ntest("reads", async () => {\n  ${statement}\n});\n`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts"];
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
