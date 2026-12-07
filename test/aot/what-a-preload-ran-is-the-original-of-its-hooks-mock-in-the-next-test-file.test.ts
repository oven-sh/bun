import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A hook of a preload mocks, before each test, a file that the preload has run. A test mocks it as well. The next test file gets the preload's run from vi.importActual(), or is told that the file is not what `bun test` has.
const kettle = `globalThis.boils = (globalThis.boils ?? 0) + 1;\nconsole.log("HEARD boiled", globalThis.boils);\nconst boil = globalThis.boils;\nexports.pour = () => "tea " + boil;\n`;
const setup = (call: string) =>
  `import { beforeEach, vi } from "bun:test";\nimport { pour } from "./kettle.cjs";\nconsole.log("HEARD setup", pour());\nbeforeEach(() => {\n  vi.${call}("./kettle.cjs", () => ({ pour: () => "hook" }));\n});\n`;
const first = {
  "one mock in a test": `vi.doMock("./kettle.cjs", () => ({ pour: () => "test" }));`,
  "two mocks in a test": `vi.doMock("./kettle.cjs", () => ({ pour: () => "test" }));\n  vi.doMock("./kettle.cjs", () => ({ pour: () => "again" }));`,
  "no mock in a test": ``,
};
const second = {
  "nothing more": ``,
  "an import": `console.log("HEARD second", (await import("./kettle.cjs")).pour());`,
};
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

async function compare(files: Record<string, string>) {
  using dir = tempDir("aot-next-file", { "package.json": "{}\n", "kettle.cjs": kettle, ...files });
  const args = ["--preload", "./setup.mjs", "./a.test.mjs", "./b.test.mjs"];
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  expect(heardIn(plain.stdout)).toContain("HEARD actual tea 1");
  if (heardIn(compiled.stdout).join("\n") !== heardIn(plain.stdout).join("\n"))
    expect(compiled.stderr).toContain("kettle.cjs");
  expect(compiled.exitCode).toBe(plain.exitCode);
}

for (const call of ["doMock", "mock"]) {
  for (const [what, inFirst] of Object.entries(first)) {
    for (const [then, inSecond] of Object.entries(second)) {
      test([`vi.${call}() in a hook`, what, then].join(", "), async () => {
        await compare({
          "setup.mjs": setup(call),
          "a.test.mjs": `import { test, vi } from "bun:test";\ntest("one", async () => {\n  ${inFirst}\n});\ntest("two", async () => {\n  ${inSecond}\n});\n`,
          "b.test.mjs": `import { test, vi } from "bun:test";\ntest("next", async () => {\n  console.log("HEARD actual", (await vi.importActual("./kettle.cjs")).pour());\n});\n`,
        });
      });
    }
  }
}
